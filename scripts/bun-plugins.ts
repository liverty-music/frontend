import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { preprocess } from '@aurelia/plugin-conventions'
import type { BunPlugin } from 'bun'
import { ossLicenses } from './vite-plugin-oss-licenses'
import { zoneNames } from './vite-plugin-zone-names'

/**
 * What Vite and its plugins give the app's source, as Bun plugins, shared by
 * `bun test` (test/bun/preload.ts) and the Bun build (scripts/build.ts). Each
 * hook mirrors a plugin or setting of `vite.config.ts`:
 *   - the app's `.ts`/`.html` go through the Aurelia conventions
 *     (`@aurelia/vite-plugin` calls the same `preprocess`), so a component's
 *     `.ts`/`.html` pair compiles into one element;
 *   - `virtual:zone-names` and `virtual:oss-licenses` come from the same plugin
 *     objects the Vite build uses;
 *   - `plain-date-engine` resolves to the native-Date engine (`resolve.alias`);
 *   - `?raw` and `?inline` imports return the file text;
 *   - `virtual:pwa-register` (VitePWA's module) is an inert stand-in until the
 *     service worker is ported (task 4.3).
 * `stylesheets` says what a stylesheet import becomes: `'stub'` an empty module
 * (the unit specs have no use for CSS), `'bundle'` leaves it to Bun.
 */
const root = resolve(import.meta.dir, '..')
const appSource = /\/(src|admin|organizer|reception|shared)\/[^?]*\.(ts|html)$/

type VirtualModulePlugin = {
	load: (this: unknown, id: string) => string | undefined
}
const virtualModules: Record<string, VirtualModulePlugin> = {
	'virtual:zone-names': zoneNames() as unknown as VirtualModulePlugin,
	'virtual:oss-licenses': ossLicenses() as unknown as VirtualModulePlugin,
}

export function viteEquivalents(options: {
	stylesheets: 'stub' | 'bundle'
}): BunPlugin {
	return {
		name: 'vite-equivalents',
		setup(build) {
			build.onResolve(
				{ filter: /^virtual:(zone-names|oss-licenses)$/ },
				(args) => ({ path: args.path, namespace: 'virtual' }),
			)
			build.onLoad({ filter: /.*/, namespace: 'virtual' }, (args) => {
				// Bun drops the `virtual:` prefix from the path it hands back.
				const id = `virtual:${args.path.replace(/^virtual:/, '')}`
				const contents = virtualModules[id]?.load.call({}, `\0${id}`)
				if (contents === undefined) throw new Error(`No virtual module ${id}`)
				return { contents, loader: 'js' }
			})

			build.onResolve({ filter: /^virtual:pwa-register$/ }, (args) => ({
				path: args.path,
				namespace: 'pwa',
			}))
			build.onLoad({ filter: /.*/, namespace: 'pwa' }, () => ({
				contents: 'export const registerSW = () => async () => {}',
				loader: 'js',
			}))

			build.onResolve({ filter: /^plain-date-engine$/ }, () => ({
				path: resolve(root, 'src/lib/plain-date/date-impl.ts'),
			}))

			build.onResolve({ filter: /\?(raw|inline)$/ }, (args) => ({
				path: resolve(
					args.importer ? resolve(args.importer, '..') : root,
					args.path.replace(/\?(raw|inline)$/, ''),
				),
				namespace: 'raw',
			}))
			build.onLoad({ filter: /.*/, namespace: 'raw' }, (args) => ({
				contents: `export default ${JSON.stringify(readFileSync(args.path, 'utf8'))}`,
				loader: 'js',
			}))
			if (options.stylesheets === 'stub') {
				build.onLoad({ filter: /\.css$/ }, () => ({
					contents: 'export default ""',
					loader: 'js',
				}))
			}

			build.onLoad({ filter: appSource }, (args) => {
				// The build's staged entry HTML (scripts/build.ts) is a page, not a template.
				if (!existsSync(args.path) || args.path.includes('/.bun-build/'))
					return undefined
				const source = readFileSync(args.path, 'utf8')
				const result = preprocess(
					{ path: args.path, contents: source },
					{ stringModuleWrap: (id: string) => id },
				)
				return { contents: result?.code ?? source, loader: 'ts' }
			})
		},
	}
}

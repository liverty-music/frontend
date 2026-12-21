import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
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
 *   - `virtual:pwa-register` is VitePWA's own client (`registerType: 'prompt'`,
 *     the worker at `/sw.js`) in the build, and an inert stand-in in the unit
 *     specs, which have no service worker.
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

/**
 * VitePWA's `virtual:pwa-register` for `registerType: 'prompt'` and the
 * `vite.config.ts` values (`/sw.js`, scope `/`, classic worker): the client the
 * plugin ships, with the placeholders it fills in at build time.
 */
function pwaRegisterClient(): string {
	// The package's `exports` do not list the client file, so it is read by path.
	const pluginRoot = dirname(
		createRequire(import.meta.url).resolve('vite-plugin-pwa/package.json'),
	)
	return readFileSync(join(pluginRoot, 'dist/client/build/register.js'), 'utf8')
		.replaceAll('__SW_AUTO_UPDATE__', 'false')
		.replaceAll('__SW_SELF_DESTROYING__', 'false')
		.replaceAll('__SW__', '/sw.js')
		.replaceAll('__SCOPE__', '/')
		.replaceAll('__TYPE__', 'classic')
}

/** A stylesheet with its `@import`s resolved, as one string. */
async function bundledStylesheet(path: string): Promise<string> {
	const result = await Bun.build({ entrypoints: [path], minify: true })
	if (!result.success) {
		throw new Error(`Cannot bundle ${path}: ${result.logs.join('\n')}`)
	}
	// A `url()` the stylesheet follows becomes a second output, which a string
	// cannot carry: fail instead of shipping a path that 404s.
	if (result.outputs.length !== 1) {
		throw new Error(
			`${path} is bundled with ${result.outputs.length - 1} asset(s); a ?inline stylesheet cannot reference files`,
		)
	}
	return await result.outputs[0].text()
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
				contents:
					options.stylesheets === 'bundle'
						? pwaRegisterClient()
						: 'export const registerSW = () => async () => {}',
				loader: 'js',
			}))

			// `VITE_DATE_ENGINE=temporal` selects the Temporal engine of the
			// differential-equivalence build only (`vite.config.ts`).
			build.onResolve({ filter: /^plain-date-engine$/ }, () => ({
				path: resolve(
					root,
					`src/lib/plain-date/${process.env.VITE_DATE_ENGINE === 'temporal' ? 'temporal' : 'date'}-impl.ts`,
				),
			}))

			build.onResolve({ filter: /\?(raw|inline)$/ }, (args) => ({
				path: resolve(
					args.importer ? resolve(args.importer, '..') : root,
					args.path.replace(/\?(raw|inline)$/, ''),
				),
				namespace: args.path.endsWith('?inline') ? 'inline' : 'raw',
			}))
			build.onLoad({ filter: /.*/, namespace: 'raw' }, (args) => ({
				contents: `export default ${JSON.stringify(readFileSync(args.path, 'utf8'))}`,
				loader: 'js',
			}))
			// `?inline` is the stylesheet after the CSS pipeline, `@import`s
			// resolved, as a string (a shadow root cannot resolve an `@import`
			// of a constructed sheet). In the unit specs the file text will do.
			build.onLoad({ filter: /.*/, namespace: 'inline' }, async (args) => {
				const css =
					options.stylesheets === 'bundle'
						? await bundledStylesheet(args.path)
						: readFileSync(args.path, 'utf8')
				return {
					contents: `export default ${JSON.stringify(css)}`,
					loader: 'js',
				}
			})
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

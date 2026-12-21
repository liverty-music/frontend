// What `bun test` needs that Vite gives Vitest (bunfig.toml preloads this file
// before test/setup.ts). The unit specs run under both runners: `bun run test`
// and the commit hook use Bun; CI's `make test` uses Vitest, because only
// Vitest reports the branch coverage `vitest.config.ts` enforces.
//
// Each hook below mirrors a plugin or setting of `vite.config.ts`:
//   - the app's `.ts`/`.html` go through the Aurelia conventions
//     (`@aurelia/vite-plugin` calls the same `preprocess`), so a component's
//     `.ts`/`.html` pair compiles into one element;
//   - `virtual:zone-names` and `virtual:oss-licenses` are served by the same
//     plugin objects the app build uses;
//   - `plain-date-engine` resolves to the native-Date engine (`resolve.alias`);
//   - `?raw` imports return the file text; any other stylesheet import is an
//     empty module, as under Vitest's `css: { include: [/\.css\?raw$/] }`.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { preprocess } from '@aurelia/plugin-conventions'
import { plugin } from 'bun'
import { ossLicenses } from '../../scripts/vite-plugin-oss-licenses'
import { zoneNames } from '../../scripts/vite-plugin-zone-names'

const root = resolve(import.meta.dir, '../..')
const appSource = /\/(src|admin|organizer|reception|shared)\/[^?]*\.(ts|html)$/

type VirtualModulePlugin = {
	load: (this: unknown, id: string) => string | undefined
}
const virtualModules: Record<string, VirtualModulePlugin> = {
	'virtual:zone-names': zoneNames() as unknown as VirtualModulePlugin,
	'virtual:oss-licenses': ossLicenses() as unknown as VirtualModulePlugin,
}

plugin({
	name: 'vite-equivalents',
	setup(build) {
		build.onResolve(
			{ filter: /^virtual:(zone-names|oss-licenses)$/ },
			(args) => ({
				path: args.path,
				namespace: 'virtual',
			}),
		)
		build.onLoad({ filter: /.*/, namespace: 'virtual' }, (args) => {
			// Bun drops the `virtual:` prefix from the path it hands back.
			const id = `virtual:${args.path.replace(/^virtual:/, '')}`
			const contents = virtualModules[id]?.load.call({}, `\0${id}`)
			if (contents === undefined) throw new Error(`No virtual module ${id}`)
			return { contents, loader: 'js' }
		})

		build.onResolve({ filter: /^plain-date-engine$/ }, () => ({
			path: resolve(root, 'src/lib/plain-date/date-impl.ts'),
		}))

		build.onResolve({ filter: /\?raw$/ }, (args) => ({
			path: resolve(
				args.importer ? resolve(args.importer, '..') : root,
				args.path.replace(/\?raw$/, ''),
			),
			namespace: 'raw',
		}))
		build.onLoad({ filter: /.*/, namespace: 'raw' }, (args) => ({
			contents: `export default ${JSON.stringify(readFileSync(args.path, 'utf8'))}`,
			loader: 'js',
		}))
		build.onLoad({ filter: /\.css$/ }, () => ({
			contents: 'export default ""',
			loader: 'js',
		}))

		build.onLoad({ filter: appSource }, (args) => {
			const source = readFileSync(args.path, 'utf8')
			const result = preprocess(
				{ path: args.path, contents: source },
				{ stringModuleWrap: (id: string) => id },
			)
			return { contents: result?.code ?? source, loader: 'ts' }
		})
	},
})

import { posix } from 'node:path'

const STATIC_RE = /(?:from|import)\s*["']((?:\.{0,2}\/)[^"'\s]+\.js)["']/g
const DYNAMIC_RE = /import\s*\(\s*["']((?:\.{0,2}\/)[^"'\s]+\.js)["']\s*\)/g

/**
 * The chunks a built chunk imports, as paths relative to `dist/`. Bun writes
 * them from the site's root (`/assets/x.js`, its `publicPath`), Rollup relative
 * to the importing chunk (`./x.js`): the build checks must follow both, or they
 * stop at the entry and pass without having looked at anything.
 */
export function chunkImports(
	source: string,
	importer: string,
): { statics: string[]; dynamics: string[] } {
	const resolve = (re: RegExp) => [
		...new Set(
			[...source.matchAll(re)].map(([, path]) =>
				path.startsWith('/')
					? path.slice(1)
					: posix.join(posix.dirname(importer), path),
			),
		),
	]
	return { statics: resolve(STATIC_RE), dynamics: resolve(DYNAMIC_RE) }
}

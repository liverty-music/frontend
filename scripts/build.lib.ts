import { dirname, join, resolve } from 'node:path'

/** The apps whose sources the fan app must never download. */
const OTHER_APPS = ['admin', 'organizer']

/**
 * The first admin or organizer source a source map lists, if any. It is the
 * check `scripts/vite-plugin-app-isolation.ts` makes from Rollup's module IDs;
 * Bun reports no modules per chunk, so the build reads the maps, and
 * `verify:bundle-isolation` cannot make it (it walks the page's imports).
 */
export function leakedSource(
	root: string,
	mapFile: string,
	sources: readonly string[],
): string | undefined {
	return sources
		.map((source) => resolve(dirname(mapFile), source))
		.find((source) =>
			OTHER_APPS.some((app) => source.startsWith(`${join(root, app)}/`)),
		)
}

/**
 * The code without its `//# sourceMappingURL=` comment. The comment is a line
 * of its own (hog adds a `//# chunkId=` line after it), so only a line that
 * starts with it counts: the same text inside a string or another comment stays.
 */
export function stripSourceMapReference(code: string): string {
	return code.replace(/^\/\/# sourceMappingURL=[^\n]*\n?/gm, '')
}

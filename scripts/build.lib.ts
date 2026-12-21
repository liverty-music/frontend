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

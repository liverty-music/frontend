import type { Plugin } from 'vite'

/** The apps of this build whose code the fan app must never download. */
const OTHER_APPS = ['admin', 'organizer']

/** Whether the fan service worker's precache leaves this output file out. */
const outsideFanPrecache = (fileName: string): boolean =>
	OTHER_APPS.some(
		(app) =>
			fileName.startsWith(`assets/${app}/`) ||
			fileName.startsWith(`assets/${app}-`),
	)

/**
 * Fails the build when a chunk holding admin or organizer code is written where
 * the fan service worker precaches it, so every fan would download it.
 * `verify:bundle-isolation` walks the page's import graph and cannot see that.
 */
export function appIsolation(root: string = process.cwd()): Plugin {
	return {
		name: 'app-isolation',
		apply: 'build',
		generateBundle(_options, bundle) {
			for (const chunk of Object.values(bundle)) {
				if (chunk.type !== 'chunk' || outsideFanPrecache(chunk.fileName)) {
					continue
				}
				const leaked = chunk.moduleIds.find((id) =>
					OTHER_APPS.some((app) => id.startsWith(`${root}/${app}/`)),
				)
				if (leaked) this.error(`${chunk.fileName} holds ${leaked}`)
			}
		},
	}
}

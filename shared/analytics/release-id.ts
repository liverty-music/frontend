/**
 * The `<meta>` of the entry page that names the PostHog release of the build.
 * The build writes it (`scripts/build.ts`) and the SDK sends it with each error
 * as `$release_id`. It is in the page rather than in a script: a built file's
 * name holds one content, and the release differs between builds that hold the
 * same code (OpenSpec change keep-every-release-loadable, design D9).
 */
export const RELEASE_ID_META = 'posthog-release-id'

/** The release ID the page names, if the build uploaded its source maps. */
export function releaseIdOf(page: Document): string | undefined {
	return (
		page
			.querySelector(`meta[name="${RELEASE_ID_META}"]`)
			?.getAttribute('content') || undefined
	)
}

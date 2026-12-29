/** The URLs in the precache manifest `workbox-build` injected into a service worker. */
export function precachedUrls(serviceWorker: string): string[] {
	return [...serviceWorker.matchAll(/"url":"([^"]+)"/g)].map(
		(match) => match[1],
	)
}

/** The precached URLs that belong to the admin or organizer app. */
export function otherAppUrls(urls: readonly string[]): string[] {
	return urls.filter((url) =>
		/(^|\/)(admin|organizer)(\/|\.html$|-[^/]*$)/.test(url),
	)
}

/**
 * The fan app's fonts (`files` of `dist/assets/`) that are not precached: a
 * virtual ticket would lose its design's typefaces without a connection.
 */
export function missingFonts(
	files: readonly string[],
	urls: readonly string[],
): string[] {
	return files.filter(
		(file) => file.endsWith('.woff2') && !urls.includes(`assets/${file}`),
	)
}

/**
 * The precached files outside `assets/`. Only a name under `assets/` changes
 * with its content and is answered by every web server (`Caddyfile`); a worker
 * installed while two releases answer side by side would store another
 * release's copy of any other file.
 */
export function outsideAssets(urls: readonly string[]): string[] {
	return urls.filter((url) => !url.startsWith('assets/'))
}

/** The precached offline pages: the worker needs exactly its release's one. */
export function offlinePages(urls: readonly string[]): string[] {
	return urls.filter((url) => /^assets\/offline-[0-9a-f]+\.html$/.test(url))
}

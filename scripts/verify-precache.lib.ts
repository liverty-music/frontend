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

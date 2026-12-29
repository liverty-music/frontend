/**
 * Service-worker fallbacks that let a fan reopen the app without a connection
 * (the tickets screen shows the last loaded list and makes entry QR codes
 * offline). Navigation is network-first; `/config.json` is served from the
 * kept copy and refreshed in the background.
 */

/** Cache Storage bucket holding the `/config.json` copies last read online. */
export const OFFLINE_CONFIG_CACHE = 'config-offline'

export interface FallbackDeps {
	fetchImpl?: typeof fetch
	cacheStorage?: CacheStorage
}

/**
 * Navigation: go to the network; when it fails, serve the app shell so the
 * client-side router can open the route (e.g. `/tickets`) offline.
 */
export async function navigateOrShell(
	request: Request,
	shell: () => Promise<Response | undefined>,
	deps: FallbackDeps = {},
): Promise<Response> {
	const fetchImpl = deps.fetchImpl ?? fetch
	try {
		return await fetchImpl(request)
	} catch (err) {
		const fallback = await shell()
		if (fallback) return fallback
		throw err
	}
}

/**
 * `/config.json`: serve the copy kept for this address at once and refresh it
 * from the network for the next start (stale-while-revalidate), so start-up
 * does not wait a round trip (1.4 s on Slow 4G). A config change made without
 * an app release reaches a device one start later.
 *
 * The address names the build of the page that asks (`loadAppConfig`), so the
 * first start of a new build finds no copy and waits for the network, whichever
 * release's worker is in control: new code never starts with an old config.
 * The copies of the last two builds are kept: the two that can run on a device
 * at once, the worker's own offline page and the page the server answers. When
 * the network fails, the newest copy answers any build, so an app
 * whose worker was just updated still opens offline.
 * `waitUntil` keeps the worker alive for the refresh.
 */
export async function configStaleWhileRevalidate(
	request: Request,
	waitUntil: (work: Promise<unknown>) => void,
	deps: FallbackDeps = {},
): Promise<Response> {
	const fetchImpl = deps.fetchImpl ?? fetch
	const cache = await (deps.cacheStorage ?? caches).open(OFFLINE_CONFIG_CACHE)
	const fromNetwork = fetchImpl(request, { cache: 'no-store' }).then(
		async (response) => {
			// The answer does not depend on keeping it: a full storage must not
			// turn a read into a failure, which another build's copy would answer.
			if (response.ok) {
				await keepLastTwo(cache, request.url, response.clone()).catch((err) =>
					console.warn('config.json: the copy was not kept', err),
				)
			}
			return response
		},
	)
	const kept = await cache.match(request.url)
	if (kept) {
		waitUntil(fromNetwork.catch(() => undefined))
		return kept
	}
	try {
		return await fromNetwork
	} catch (err) {
		const newest = await newestCopy(cache)
		if (newest) return newest
		throw err
	}
}

/**
 * The `/config.json` copy last read online, for worker code that runs without
 * a page and so asks for no build's address. Undefined when none is kept.
 */
export async function newestKeptConfig(
	cacheStorage: CacheStorage = caches,
): Promise<Response | undefined> {
	return newestCopy(await cacheStorage.open(OFFLINE_CONFIG_CACHE))
}

/** `keys()` answers in the order the copies were put. */
async function newestCopy(cache: Cache): Promise<Response | undefined> {
	const newest = (await cache.keys()).at(-1)
	return newest && cache.match(newest.url)
}

/** Stores `response` under `url` and drops all but the last two copies. */
async function keepLastTwo(
	cache: Cache,
	url: string,
	response: Response,
): Promise<void> {
	await cache.put(url, response)
	// `keys()` answers in the order the copies were put.
	for (const old of (await cache.keys()).slice(0, -2)) await cache.delete(old)
}

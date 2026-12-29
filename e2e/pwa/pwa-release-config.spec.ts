import { type BrowserContext, expect, type Page, test } from '../support/test'

/**
 * A release reaches a device while the service worker of the previous release
 * is still in control: the new worker takes over only later. The page of the
 * new release must read its own release's `/config.json`, not the copy that
 * worker kept (OpenSpec `global/analytics`, "Events state the app's release").
 *
 * The release is played by what the server answers: the `releaseVersion` of
 * `/config.json` and the build the entry page names. The worker in control
 * stays the one installed first. The page is opened on `/about`, whose
 * navigation goes to the server: `/` is answered from the precache.
 */

const FAN_WEB = 'components/infrastructure/fan/web/global'
const SPEC = [
	`@spec ${FAN_WEB}/analytics "First start after a release"`,
	`@spec ${FAN_WEB}/service-worker "First start after a release"`,
	`@spec ${FAN_WEB}/service-worker "Without a connection after an update"`,
].join(' ')
const PAGE = '/about'

/** Serve `/config.json` naming the release `served.release`, to the worker too. */
async function serveRelease(
	context: BrowserContext,
	served: { release: string },
): Promise<void> {
	await context.route('**/config.json*', async (route) => {
		const response = await route.fetch()
		const config = (await response.json()) as Record<string, unknown>
		await route.fulfill({
			response,
			json: { ...config, releaseVersion: served.release },
		})
	})
}

/** From now on the server answers the entry page of another build. */
async function serveNextBuild(context: BrowserContext): Promise<void> {
	await context.route(
		(url) => url.pathname === PAGE,
		async (route) => {
			const response = await route.fetch()
			const html = await response.text()
			await route.fulfill({
				response,
				body: html.replace(
					/(<meta name="app-build" content=")[^"]*/,
					'$1the-next-build',
				),
			})
		},
	)
}

/** Loads the page and returns the release of the config the app read. */
async function releaseReadBy(
	page: Page,
	load: () => Promise<unknown>,
): Promise<string> {
	const answered = page.waitForResponse(
		(response) => new URL(response.url()).pathname === '/config.json',
	)
	await load()
	const response = await answered
	// The assertion is about what the worker answers, so it has to be in control.
	expect(response.fromServiceWorker()).toBe(true)
	const config = (await response.json()) as { releaseVersion: string }
	await expect(page.locator('au-viewport').first()).not.toBeEmpty()
	return config.releaseVersion
}

/** Waits until the worker controls the page and has precached the app. */
async function workerInControl(page: Page): Promise<void> {
	await page.evaluate(async () => {
		await navigator.serviceWorker.ready
		if (navigator.serviceWorker.controller) return
		await new Promise((resolve) =>
			navigator.serviceWorker.addEventListener('controllerchange', resolve, {
				once: true,
			}),
		)
	})
}

test(`the first start after a release reads that release's config ${SPEC}`, async ({
	page,
	context,
}) => {
	const served = { release: 'v1.0.0' }
	await serveRelease(context, served)
	await page.goto(PAGE)
	await workerInControl(page)
	// The second start is answered by the worker, which keeps the config.
	expect(await releaseReadBy(page, () => page.reload())).toBe('v1.0.0')

	served.release = 'v2.0.0'
	await serveNextBuild(context)

	expect(await releaseReadBy(page, () => page.reload())).toBe('v2.0.0')

	// Without a connection the worker serves its own entry page, and that build's
	// kept config answers it.
	await context.unrouteAll()
	await context.setOffline(true)
	expect(await releaseReadBy(page, () => page.reload())).toBe('v1.0.0')

	// A worker updated since the last start online holds only an earlier build's
	// config: the app still starts, with the newest one it has.
	await page.evaluate(async () => {
		const cache = await caches.open('config-offline')
		const [own] = await cache.keys()
		await cache.delete(own)
	})
	expect(await releaseReadBy(page, () => page.reload())).toBe('v2.0.0')
})

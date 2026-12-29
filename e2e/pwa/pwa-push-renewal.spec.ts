import {
	type BrowserContext,
	expect,
	type Page,
	test,
	type Worker,
} from '../support/test'

/**
 * The push renewal in the built service worker, on a device that carries the
 * copy of `/config.json` that releases up to v1.215.x kept for the renewal and
 * never refreshed. The push service itself is not reached: the worker's
 * `subscribe` is replaced by one that records the key it was given.
 */

const SPEC = 'components/infrastructure/fan/web/global/service-worker'

/** From now on the server names this key in `/config.json`. */
async function serveKey(
	context: BrowserContext,
	vapidPublicKey: string,
): Promise<void> {
	await context.unrouteAll()
	await context.route('**/config.json*', async (route) => {
		const response = await route.fetch()
		const config = (await response.json()) as Record<string, unknown>
		await route.fulfill({ response, json: { ...config, vapidPublicKey } })
	})
}

/** Opens the app with the old bucket in place before its worker is installed. */
async function openOnUpdatedDevice(page: Page): Promise<Worker> {
	// A plain file: no page script runs, so no worker is registered yet.
	await page.goto('/config.json')
	await page.evaluate(async () => {
		const cache = await caches.open('runtime-config')
		await cache.put(
			'/config.json',
			new Response(JSON.stringify({ vapidPublicKey: 'key-a' })),
		)
	})
	await page.goto('/consent')
	await page.evaluate(async () => {
		await navigator.serviceWorker.ready
	})
	const [worker] = page.context().serviceWorkers()
	return worker
}

/** Fires `pushsubscriptionchange` and returns the key the worker subscribes with. */
function keyOfRenewal(worker: Worker): Promise<unknown> {
	return worker.evaluate(
		() =>
			new Promise((resolve) => {
				PushManager.prototype.getSubscription = async () => null
				PushManager.prototype.subscribe = async (options) => {
					resolve(options?.applicationServerKey)
					return {} as PushSubscription
				}
				const scope = globalThis as unknown as {
					ExtendableEvent: typeof Event
				}
				globalThis.dispatchEvent(
					new scope.ExtendableEvent('pushsubscriptionchange'),
				)
			}),
	)
}

test(`a renewal after the VAPID key was replaced uses the new key @spec ${SPEC} "Browser rotates the subscription"`, async ({
	page,
	context,
}) => {
	await serveKey(context, 'key-a')
	const worker = await openOnUpdatedDevice(page)
	// A start under the worker's control: it keeps the configuration with key A.
	await page.reload()
	await expect
		.poll(() => page.evaluate(() => caches.has('config-offline')))
		.toBe(true)

	await serveKey(context, 'key-b')

	expect(await keyOfRenewal(worker)).toBe('key-b')
})

test('the worker deletes the config bucket earlier releases left', async ({
	page,
}) => {
	await openOnUpdatedDevice(page)

	await expect
		.poll(() => page.evaluate(() => caches.has('runtime-config')))
		.toBe(false)
})

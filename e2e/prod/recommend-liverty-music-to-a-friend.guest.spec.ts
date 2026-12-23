import { gunzipSync } from 'node:zlib'

import { type BrowserContext, devices, expect, test } from '@playwright/test'

import { optOutOfAnalytics } from './onboarding'
import { deleteFromSettings, signUp, throwawayEmail } from './throwaway-account'

/**
 * Story `recommend-liverty-music-to-a-friend` against production: a fan shares
 * a Concert page, and a friend opens the shared address, follows the performer
 * as a guest and signs up with a throwaway account the spec deletes again.
 *
 * The friend runs with Analytics on, and everything the app sends to PostHog
 * is answered by the spec and read there, so a run adds no usage events.
 * The concert is the first one the public sitemap lists.
 */
test.use({
	trace: 'off',
	screenshot: 'off',
	video: 'off',
	// A service worker's requests do not pass through `route`.
	serviceWorkers: 'block',
})

const ACCOUNT = { email: throwawayEmail('shared-concert') }

type SentEvent = {
	event: string
	properties: Record<string, unknown>
	$set_once?: Record<string, unknown>
}

/** The events of a PostHog request body: gzip, `data=` base64, or JSON. */
function eventsIn(body: Buffer): SentEvent[] {
	let text =
		body[0] === 0x1f && body[1] === 0x8b
			? gunzipSync(body).toString()
			: body.toString()
	if (text.startsWith('data=')) {
		const data = new URLSearchParams(text).get('data') ?? ''
		text = Buffer.from(data, 'base64').toString()
	}
	const payload = JSON.parse(text)
	const list = Array.isArray(payload) ? payload : (payload.batch ?? [payload])
	return list.filter((e: Partial<SentEvent>) => e.event && e.properties)
}

/** Answer PostHog in its place and collect the events the app sends. */
async function collectEvents(
	context: BrowserContext,
	apiHost: string,
): Promise<SentEvent[]> {
	const sent: SentEvent[] = []
	await context.route(`${apiHost}/**`, async (route) => {
		const request = route.request()
		const body = request.postDataBuffer()
		const path = new URL(request.url()).pathname
		// Session recording and feature flag requests carry no events.
		if (body && /^\/(e|i\/v0\/e|batch|capture|track)\/?$/.test(path)) {
			sent.push(...eventsIn(body))
		}
		const script = path.endsWith('.js')
		await route.fulfill({
			status: 200,
			contentType: script ? 'text/javascript' : 'application/json',
			headers: {
				'access-control-allow-origin':
					request.headers().origin ?? 'https://liverty-music.app',
				'access-control-allow-credentials': 'true',
			},
			body: script ? '' : '{}',
		})
	})
	return sent
}

let accountMayExist = false
const accountDeleted = () => {
	accountMayExist = false
}

test.describe('recommend Liverty Music to a friend', () => {
	// A failed run may leave the account in production.
	test.afterEach(async ({ page }, testInfo) => {
		if (testInfo.status === testInfo.expectedStatus || !accountMayExist) return
		testInfo.setTimeout(testInfo.timeout + 120_000)
		await (async () => {
			await page.goto('/settings')
			await deleteFromSettings(page, accountDeleted)
		})().catch(() => {
			console.warn(
				`${ACCOUNT.email} may be left in production: delete it on the admin console's Users screen`,
			)
		})
	})

	test('a friend signs up from a shared concert and is counted under the share', async ({
		context,
		page,
		browser,
		baseURL,
		request,
	}) => {
		// @spec stories/recommend-liverty-music-to-a-friend "Friend signs up from a shared concert"
		test.setTimeout(300_000)
		const sitemap = await (await request.get('/sitemap.xml')).text()
		const concertPath = sitemap.match(/\/concerts\/[0-9a-f-]+/)?.[0]
		expect(concertPath, 'the sitemap lists no concert').toBeTruthy()

		// The fan shares the concert; the share sheet is stood in for.
		const fanDevice = await browser.newContext({
			...devices['Pixel 7'],
			baseURL,
			locale: 'ja-JP',
			timezoneId: 'Asia/Tokyo',
		})
		let shared = ''
		try {
			const fan = await fanDevice.newPage()
			await optOutOfAnalytics(fan)
			await fan.exposeFunction('sharedAddress', (url: string) => {
				shared = url
			})
			await fan.addInitScript(() => {
				navigator.share = async (data) => {
					await (
						window as unknown as {
							sharedAddress(url: string): Promise<void>
						}
					).sharedAddress(data?.url ?? '')
				}
			})
			await fan.goto(`${concertPath}?lang=ja`)
			await fan.getByTestId('event-share').click({ timeout: 30_000 })
			await expect.poll(() => shared).toContain('utm_campaign=concert')
		} finally {
			await fanDevice.close()
		}

		// The friend. posthog-js sends nothing from a browser that says it is
		// automated.
		await context.addInitScript(() => {
			Object.defineProperty(Navigator.prototype, 'webdriver', {
				get: () => false,
			})
			Object.defineProperty(Navigator.prototype, 'userAgentData', {
				get: () => undefined,
			})
			// A beacon sent as the page is left does not pass through `route`
			// and would reach PostHog.
			Object.defineProperty(Navigator.prototype, 'sendBeacon', {
				value: () => true,
			})
		})
		await context.credentials.install()
		const config = await (await request.get('/config.json')).json()
		// Without it the app would send to PostHog's own host, past the route.
		expect(
			config.posthogApiHost,
			'/config.json names no PostHog host',
		).toBeTruthy()
		const sent = await collectEvents(context, config.posthogApiHost)
		const named = (name: string) => sent.filter((e) => e.event === name)

		await page.goto(shared)
		const follow = page.getByTestId('event-follow').first()
		await follow.click({ timeout: 30_000 })
		await expect(follow).toHaveAttribute('aria-pressed', 'true')
		await expect
			.poll(() => named('artist.follow.guest').length, { timeout: 30_000 })
			.toBe(1)

		await signUp(page, ACCOUNT.email, () => {
			accountMayExist = true
		})
		await expect
			.poll(() => named('$identify').length, { timeout: 30_000 })
			.toBe(1)

		const [identify] = named('$identify')
		expect(identify.$set_once ?? identify.properties.$set_once).toMatchObject({
			$initial_utm_source: 'share',
			$initial_utm_campaign: 'concert',
		})
		for (const event of sent.filter((e) => e.event !== '$snapshot')) {
			expect(event.properties, event.event).toMatchObject({
				utm_source: 'share',
				utm_campaign: 'concert',
			})
		}

		await deleteFromSettings(page, accountDeleted)
	})
})

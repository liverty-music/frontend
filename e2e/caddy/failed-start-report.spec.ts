/**
 * A start of the fan app that fails is reported to PostHog, and so is every
 * error of a fan with analytics off (OpenSpec change
 * `report-bootstrap-failures`). The app runs as production serves it: the build
 * in `dist/` behind the shipped Caddy image, whose template writes PostHog's
 * address into the page. PostHog itself is answered locally.
 *
 * Needs Docker, Chromium and a build in `dist/`:
 *   bun run build && bun run test:caddy failed-start-report
 */
import { expect, type Page, test } from '@playwright/test'

import {
	ANALYTICS_CONFIG,
	looksLikeABrowser,
	named,
	recordPostHog,
	type SentEvent,
} from '../support/posthog'
import { type FanWeb, startFanWeb } from './fan-web'

const RELEASE = 'v9.9.9'
/** An address whose query must not leave the device. */
const ADDRESS = '/welcome?from=push&ref=member-a&code=secret'
/** Properties that would say who the fan is or what they did before. */
const IDENTIFYING = [
	'$exception_steps',
	'$device_id',
	'$session_id',
	'$window_id',
	'$user_id',
	'$trace_id',
	'$span_id',
]

/** The fan web with analytics and a release in its `/config.json`. */
const released = (own: string): string =>
	JSON.stringify({
		...JSON.parse(own),
		...ANALYTICS_CONFIG,
		releaseVersion: RELEASE,
	})

const heading = (page: Page) =>
	page.getByRole('heading', { name: 'アプリを起動できませんでした' })

const reloadButton = (page: Page) =>
	page.getByRole('button', { name: '再読み込み' })

/** Nothing leaves this machine; returns the events PostHog would receive. */
async function open(page: Page, base: string): Promise<SentEvent[]> {
	await page.route(
		(url) => url.origin !== base,
		(route) => route.abort(),
	)
	await looksLikeABrowser(page)
	return recordPostHog(page)
}

const reports = (events: SentEvent[]) => named(events, '$exception')

/** The fan turned 利用状況を共有する off in Settings. */
const analyticsOff = (page: Page) =>
	page.addInitScript(() =>
		localStorage.setItem(
			'consent.state',
			JSON.stringify({ version: 2, analytics: false, sessionReplay: false }),
		),
	)

/** The ID an event was sent under. */
const distinctId = (event: SentEvent): unknown =>
	(event as unknown as { distinct_id?: string }).distinct_id ??
	event.properties.distinct_id

/** The one error report. */
async function theReport(events: SentEvent[]) {
	await expect
		.poll(() => reports(events).length, {
			message: 'error reports sent',
			timeout: 15_000,
		})
		.toBe(1)
	const { properties } = reports(events)[0]
	const [exception] = properties.$exception_list as {
		type: string
		value: string
		stacktrace?: { frames: unknown[] }
	}[]
	return { properties, exception }
}

test.use({ serviceWorkers: 'block' })

test.describe('a failed start of the fan app', () => {
	let web: FanWeb
	/** The entry script's path, as the page names it. */
	let entry = ''

	test.beforeAll(async () => {
		// The first pull on a machine downloads the image.
		test.setTimeout(5 * 60 * 1000)
		web = await startFanWeb(released)
		const page = await (await fetch(`${web.base}/`)).text()
		entry = /\/assets\/index-[a-z0-9]+\.js/.exec(page)?.[0] ?? ''
		expect(entry).not.toBe('')
	})

	test.afterAll(() => web?.stop())

	const refuseEntry = (page: Page) =>
		page.route(`**${entry}`, (route) => route.fulfill({ status: 404 }))

	// @spec components/infrastructure/fan/web/global/app-shell "The entry script cannot be loaded"
	// @spec components/infrastructure/fan/web/global/app-shell "Report of a released app"
	// @spec components/infrastructure/fan/web/global/app-shell "Address with a referral code"
	test('is reported when the entry script cannot be loaded', async ({
		page,
	}) => {
		const events = await open(page, web.base)
		await refuseEntry(page)

		await page.goto(`${web.base}${ADDRESS}`)

		await expect(heading(page)).toBeVisible()
		const { properties, exception } = await theReport(events)
		expect(exception).toMatchObject({
			type: 'StartupError',
			value: `${entry.split('/').pop()}: could not be loaded`,
		})
		// Without a stack each release's file gets an issue of its own.
		expect(exception.stacktrace).toBeUndefined()
		expect(properties).toMatchObject({
			error_source: 'entry_script_error',
			release_version: RELEASE,
			display_mode: 'browser',
			$current_url: `${web.base}/welcome`,
			has_ref: true,
			$process_person_profile: false,
		})
		expect(JSON.stringify(properties)).not.toMatch(/member-a|secret/)
	})

	// @spec components/infrastructure/fan/web/global/analytics "Report of a failed start keeps no query"
	test('keeps no part of the address after the path', async ({ page }) => {
		const events = await open(page, web.base)
		await refuseEntry(page)

		// Hyphens, so that no file name's hash in the report can match by chance.
		await page.goto(
			`${web.base}/timetable?artists=first-artist,second-artist&from=welcome`,
		)

		const { properties } = await theReport(events)
		expect(properties.$current_url).toBe(`${web.base}/timetable`)
		expect(JSON.stringify(properties)).not.toMatch(
			/first-artist|second-artist|from=/,
		)
	})

	// @spec components/infrastructure/fan/web/global/app-shell "The entry script throws while it runs"
	test('is reported when the entry script throws while it runs', async ({
		page,
	}) => {
		const events = await open(page, web.base)
		await page.route(`**${entry}`, (route) =>
			route.fulfill({
				contentType: 'text/javascript',
				body: 'throw new TypeError("no such feature")',
			}),
		)

		await page.goto(`${web.base}/welcome`)

		await expect(heading(page)).toBeVisible()
		const { properties, exception } = await theReport(events)
		expect(properties.error_source).toBe('entry_script_error')
		expect(exception).toMatchObject({
			type: 'TypeError',
			value: 'no such feature',
		})
		expect(exception.stacktrace?.frames.length).toBeGreaterThan(0)
	})

	// @spec components/infrastructure/fan/web/global/app-shell "The configuration cannot be loaded"
	test('is reported when the bootstrap throws', async ({ page }) => {
		const events = await open(page, web.base)
		await page.route('**/config.json*', (route) =>
			route.fulfill({ status: 404 }),
		)

		await page.goto(`${web.base}/welcome`)

		await expect(heading(page)).toBeVisible()
		const { properties, exception } = await theReport(events)
		expect(properties).toMatchObject({
			error_source: 'bootstrap_error',
			release_version: RELEASE,
		})
		expect(exception.value).toContain('config.json fetch failed: HTTP 404')
		expect(exception.stacktrace?.frames.length).toBeGreaterThan(0)
	})

	// @spec components/infrastructure/fan/web/global/app-shell "The opened screen's file cannot be loaded"
	test("is reported when the opened screen's file cannot be loaded", async ({
		page,
	}) => {
		const events = await open(page, web.base)
		await page.route('**/assets/welcome-route-*.js', (route) =>
			route.fulfill({ status: 404 }),
		)

		await page.goto(`${web.base}/welcome`)

		// The shell is up, so the page error stands in the place of the screen.
		await expect(page.locator('page-error')).toBeVisible()
		await expect(heading(page)).toHaveCount(0)
		const { properties, exception } = await theReport(events)
		expect(properties.error_source).toBe('router_navigation_error')
		expect(exception.value).toMatch(/welcome-route-[a-z0-9]+\.js/)
	})

	for (const { name, file } of [
		{ name: 'the entry script', file: '**/assets/index-*.js' },
		{ name: "the opened screen's file", file: '**/assets/welcome-route-*.js' },
	]) {
		// @spec components/infrastructure/fan/web/global/app-shell "A reload repairs the start"
		test(`is not reported when a reload loads ${name}`, async ({ page }) => {
			const events = await open(page, web.base)
			let documents = 0
			page.on('request', (request) => {
				if (request.isNavigationRequest()) documents++
			})
			await page.route(file, (route) =>
				documents > 1 ? route.fallback() : route.fulfill({ status: 404 }),
			)
			// The failed page runs on until the server answers the reload.
			await page.route(`${web.base}/welcome`, async (route) => {
				if (documents > 1) await new Promise((done) => setTimeout(done, 1000))
				return route.fallback()
			})

			await page.goto(`${web.base}/welcome`)

			await expect(page.getByTestId('welcome-get-started')).toBeVisible()
			expect(documents).toBe(2)
			// eslint-disable-next-line playwright/no-wait-for-timeout -- an absence check; a report that is not sent has no event to wait for
			await page.waitForTimeout(1500)
			expect(reports(events)).toEqual([])
		})
	}

	// @spec components/infrastructure/fan/web/global/app-shell "Analytics off"
	test('is reported when the fan turned analytics off', async ({ page }) => {
		const events = await open(page, web.base)
		await analyticsOff(page)
		await refuseEntry(page)

		await page.goto(`${web.base}${ADDRESS}`)

		await expect(heading(page)).toBeVisible()
		const { properties, exception } = await theReport(events)
		// The same content as with analytics on.
		expect(exception.value).toBe(
			`${entry.split('/').pop()}: could not be loaded`,
		)
		expect(properties).toMatchObject({
			error_source: 'entry_script_error',
			release_version: RELEASE,
			display_mode: 'browser',
			$current_url: `${web.base}/welcome`,
			has_ref: true,
			$process_person_profile: false,
		})
	})

	// @spec components/infrastructure/fan/web/global/app-shell "The report cannot be sent"
	test('leaves the error screen as it is when PostHog does not answer', async ({
		page,
	}) => {
		await open(page, web.base)
		// Registered after `open`, so it answers in its place: never.
		await page.route(`${ANALYTICS_CONFIG.posthogApiHost}/**`, () => {})
		await refuseEntry(page)
		const sent = page.waitForRequest(/\/i\/v0\/e\//)

		await page.goto(`${web.base}/welcome`)

		await sent
		await expect(heading(page)).toBeVisible()
		await expect(reloadButton(page)).toBeEnabled()
		await reloadButton(page).click()
		await expect(heading(page)).toBeVisible()
	})

	// @spec components/infrastructure/fan/web/global/app-shell "Two failed starts of one device"
	test('sends two reports with no ID in common for two failed starts', async ({
		page,
	}) => {
		const events = await open(page, web.base)
		await refuseEntry(page)

		await page.goto(`${web.base}/welcome`)
		await expect.poll(() => reports(events).length).toBe(1)
		await reloadButton(page).click()
		await expect.poll(() => reports(events).length).toBe(2)

		const [first, second] = reports(events)
		expect(distinctId(first)).toEqual(expect.any(String))
		expect(distinctId(first)).not.toBe(distinctId(second))
		for (const { properties } of [first, second]) {
			for (const name of IDENTIFYING) {
				expect(properties, name).not.toHaveProperty(name)
			}
		}
	})

	// @spec components/infrastructure/fan/web/global/error-report "Analytics off still sends the report"
	// @spec components/infrastructure/fan/web/global/error-report "Two errors of one fan with analytics off"
	// @spec components/infrastructure/fan/web/global/error-report "An error that repeats without end"
	// @spec components/infrastructure/fan/web/global/error-report "Tokens are redacted from the report"
	test('an error of the running app is reported without IDs and steps when the fan turned analytics off', async ({
		page,
	}) => {
		const events = await open(page, web.base)
		await analyticsOff(page)
		// The offline page has no lines of Caddy's template, so the running app
		// must not need them.
		await page.route('**/welcome?*', async (route) => {
			const response = await route.fetch()
			const html = await response.text()
			const metas =
				/<meta name="(posthog-api-host|posthog-project-key|release-version)"[^>]*>/g
			await route.fulfill({ response, body: html.replace(metas, '') })
		})
		await page.goto(`${web.base}/welcome?from=push&ref=member-a`)
		await expect(page.getByTestId('welcome-get-started')).toBeVisible()
		const fail = () =>
			page.evaluate(() => {
				setTimeout(() => {
					throw new TypeError('boom Bearer abc.def')
				})
			})

		await fail()

		const { properties, exception } = await theReport(events)
		expect(exception.value).toBe('boom Bearer [REDACTED]')
		expect(properties).toMatchObject({
			error_source: 'unhandled_error',
			release_version: RELEASE,
			has_ref: true,
			$current_url: `${web.base}/welcome`,
			$process_person_profile: false,
		})
		for (const name of IDENTIFYING) {
			expect(properties, name).not.toHaveProperty(name)
		}

		// Nothing links the fan's two reports, and nothing else is sent.
		await fail()
		await expect.poll(() => reports(events).length).toBe(2)
		const ids = events.map(distinctId)
		expect(ids[0]).toEqual(expect.any(String))
		expect(ids[0]).not.toBe(ids[1])
		expect(events.map(({ event }) => event)).toEqual([
			'$exception',
			'$exception',
		])

		// An error that repeats without end stops at 10 reports a minute.
		await page.evaluate(() => {
			for (let i = 0; i < 100; i++) {
				setTimeout(() => {
					throw new TypeError('again')
				})
			}
		})
		await expect.poll(() => reports(events).length).toBe(10)
		// eslint-disable-next-line playwright/no-wait-for-timeout -- an absence check; a report that is not sent has no event to wait for
		await page.waitForTimeout(1000)
		expect(events).toHaveLength(10)
	})
})

// What a bad edit of the ConfigMap does to every fan: the page's own request
// gets the file, and the server's template reads the same text.
// @spec components/infrastructure/fan/web/global/app-shell "The configuration is not valid JSON"
test('a failed start is reported when the mounted config.json is not JSON', async ({
	page,
}) => {
	test.setTimeout(5 * 60 * 1000)
	const web = await startFanWeb((own) => released(own).replace(/}$/, ',}'))
	try {
		const events = await open(page, web.base)
		await page.goto(`${web.base}/welcome`)
		await expect(heading(page)).toBeVisible()
		const { properties, exception } = await theReport(events)
		expect(properties).toMatchObject({
			error_source: 'bootstrap_error',
			release_version: RELEASE,
		})
		expect(exception.value).toContain('config.json')
	} finally {
		web.stop()
	}
})

test('a config.json that names no PostHog leaves the page as it is', async ({
	page,
}) => {
	test.setTimeout(5 * 60 * 1000)
	const web = await startFanWeb(() => 'not json')
	try {
		const events = await open(page, web.base)
		await page.goto(`${web.base}/welcome`)
		await expect(heading(page)).toBeVisible()
		// eslint-disable-next-line playwright/no-wait-for-timeout -- an absence check; a report that is not sent has no event to wait for
		await page.waitForTimeout(1500)
		expect(events).toEqual([])
	} finally {
		web.stop()
	}
})

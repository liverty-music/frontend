import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { createErrorReporter } from '../../../shared/start-guard/error-reporter'
import { ROUTE_SPECS } from '../../../src/route-specs'

const HOST = 'https://eu.i.posthog.com'
const ABOUT = { error_source: 'bootstrap_error' }
const TARGET = { apiHost: HOST, projectKey: 'phc_key', release: 'v9.9.9' }

interface SentReport {
	distinct_id: string
	properties: Record<string, unknown> & {
		$exception_list: { type: string; value: string }[]
	}
}

describe('createErrorReporter', () => {
	const fetch = vi.fn()

	beforeEach(() => {
		fetch.mockReset().mockResolvedValue({ ok: true })
		vi.stubGlobal('fetch', fetch)
		window.history.replaceState(null, '', '/welcome?ref=member-a#top')
	})

	afterEach(() => {
		document.head.replaceChildren()
		window.history.replaceState(null, '', '/')
		vi.useRealTimers()
		vi.unstubAllGlobals()
		vi.restoreAllMocks()
		Reflect.deleteProperty(navigator, 'webdriver')
	})

	function sent(index = 0): SentReport {
		return JSON.parse(fetch.mock.calls[index][1].body as string)
	}

	/** What Caddy's template writes into the page. */
	function namePostHogInThePage(): void {
		for (const [name, content] of [
			['posthog-api-host', HOST],
			['posthog-project-key', 'phc_page'],
			['release-version', 'v1.0.0'],
			['posthog-release-id', 'release-id'],
		]) {
			const meta = document.createElement('meta')
			meta.name = name
			meta.content = content
			document.head.append(meta)
		}
	}

	it('sends to the PostHog the page names, without the query', async () => {
		namePostHogInThePage()

		const accepted = await createErrorReporter()(new TypeError('boom'), ABOUT)

		expect(accepted).toBe(true)
		expect(fetch.mock.calls[0][0]).toBe(`${HOST}/i/v0/e/`)
		expect(fetch.mock.calls[0][1]).toMatchObject({
			method: 'POST',
			keepalive: true,
		})
		expect(sent()).toMatchObject({
			api_key: 'phc_page',
			event: '$exception',
			properties: {
				$exception_list: [{ type: 'TypeError', value: 'boom' }],
				error_source: 'bootstrap_error',
				release_version: 'v1.0.0',
				$release_id: 'release-id',
				$current_url: `${location.origin}/welcome`,
				has_ref: true,
				display_mode: 'browser',
				$process_person_profile: false,
			},
		})
	})

	// @spec components/infrastructure/fan/web/global/error-report "Error on a filtered timetable with analytics off"
	it('keeps no part of a filtered timetable after its path', async () => {
		window.history.replaceState(
			null,
			'',
			'/timetable?artists=a1,a2&journey=tour',
		)

		await createErrorReporter()(new Error('boom'), ABOUT, TARGET)

		expect(sent().properties.$current_url).toBe(`${location.origin}/timetable`)
		// The query, not the word: the stack trace holds file paths, and a checkout
		// path may name artists.
		expect(fetch.mock.calls[0][1].body).not.toMatch(/artists=|a1,a2|journey=/)
	})

	it('sends to the EU host when the page names none', async () => {
		const meta = document.createElement('meta')
		meta.name = 'posthog-project-key'
		meta.content = 'phc_page'
		document.head.append(meta)

		await createErrorReporter()(new Error('boom'), ABOUT)

		expect(fetch.mock.calls[0][0]).toBe(`${HOST}/i/v0/e/`)
	})

	// A route that names a record of the fan in its path has to be masked in
	// the sender; the ID of a concert names a public Event.
	// @spec components/infrastructure/fan/web/global/error-report "Error on an order's page with analytics off"
	it('keeps the ID of no record of the fan in an address of the app', async () => {
		const paths = Object.values(ROUTE_SPECS)
			.map(({ path }) => path)
			.filter((path) => path.includes(':') && !path.startsWith('concerts/:id'))
		expect(paths).toContain('orders/:orderId')

		for (const path of paths) {
			fetch.mockClear()
			const address = `/${path.replace(/:\w+/g, 'x1y2z3')}`
			window.history.replaceState(null, '', address)

			await createErrorReporter()(
				new Error(`no screen at ${address}`),
				ABOUT,
				TARGET,
			)

			expect(fetch.mock.calls[0][1].body).not.toContain('x1y2z3')
		}
	})

	// @spec components/infrastructure/fan/web/global/error-report "Tokens are redacted from the report"
	it('redacts a token in the message and in the cause', async () => {
		const jwt = `eyJ${'a'.repeat(20)}.payload.signature`

		await createErrorReporter()(
			new Error('Bearer abc.def', { cause: new Error(`got ${jwt}`) }),
			ABOUT,
			TARGET,
		)

		expect(sent().properties.$exception_list.map(({ value }) => value)).toEqual(
			['Bearer [REDACTED]', 'got [JWT_REDACTED]'],
		)
	})

	// @spec components/infrastructure/fan/web/global/analytics "Error report on a referral link"
	it('keeps no query of an address that an error message quotes', async () => {
		window.history.replaceState(null, '', '/concerts/x?ref=member-a')

		await createErrorReporter()(
			new Error(
				`Failed to load ${location.origin}/concerts/x?state=1&ref=member-a`,
			),
			ABOUT,
			TARGET,
		)

		expect(sent().properties.$exception_list[0].value).toBe(
			`Failed to load ${location.origin}/concerts/x`,
		)
		expect(sent().properties.$current_url).toBe(`${location.origin}/concerts/x`)
		expect(sent().properties.has_ref).toBe(true)
		expect(fetch.mock.calls[0][1].body).not.toContain('member-a')
	})

	it('asks PostHog to derive no location from the address it connects from', async () => {
		await createErrorReporter()(new Error('boom'), ABOUT, TARGET)

		expect(sent().properties.$geoip_disable).toBe(true)
	})

	it('records a rejection with a plain value', async () => {
		await createErrorReporter()({ code: 3 }, ABOUT, TARGET)

		expect(sent().properties.$exception_list[0].value).toContain('code')
		expect(sent().properties.$exception_list[0].value).not.toContain(
			'[object Object]',
		)
	})

	it('sends nothing when the page names no PostHog', async () => {
		const accepted = await createErrorReporter()(new Error('boom'), ABOUT)

		expect(accepted).toBe(false)
		expect(fetch).not.toHaveBeenCalled()
	})

	it('sends nothing from an automated browser', async () => {
		Object.defineProperty(navigator, 'webdriver', {
			value: true,
			configurable: true,
		})

		const accepted = await createErrorReporter()(
			new Error('boom'),
			ABOUT,
			TARGET,
		)

		expect(accepted).toBe(false)
		expect(fetch).not.toHaveBeenCalled()
	})

	it('answers false, and does not reject, when fetch throws', async () => {
		fetch.mockImplementation(() => {
			throw new TypeError('blocked')
		})

		await expect(
			createErrorReporter()(new Error('boom'), ABOUT, TARGET),
		).resolves.toBe(false)
	})

	it('answers false for an error no report can be built from', async () => {
		const hostile = new Proxy(
			{},
			{
				get: () => {
					throw new Error('no')
				},
				getPrototypeOf: () => {
					throw new Error('no')
				},
				has: () => {
					throw new Error('no')
				},
				ownKeys: () => {
					throw new Error('no')
				},
			},
		)

		await expect(createErrorReporter()(hostile, ABOUT, TARGET)).resolves.toBe(
			false,
		)
		expect(fetch).not.toHaveBeenCalled()
	})

	it('answers false for an answer that is not a success', async () => {
		fetch.mockResolvedValue({ ok: false, status: 400 })

		await expect(
			createErrorReporter()(new Error('boom'), ABOUT, TARGET),
		).resolves.toBe(false)
	})

	// @spec components/infrastructure/fan/web/global/error-report "Two errors of one fan with analytics off"
	it('gives two reports no ID in common', async () => {
		const report = createErrorReporter()

		await report(new Error('one'), ABOUT, TARGET)
		await report(new Error('two'), ABOUT, TARGET)

		expect(sent(0).distinct_id).not.toBe(sent(1).distinct_id)
	})

	// @spec components/infrastructure/fan/web/global/error-report "An error that repeats without end"
	it('sends at most 10 reports within one minute', async () => {
		vi.useFakeTimers()
		const report = createErrorReporter()

		for (let i = 0; i < 100; i++) {
			await report(new Error('again'), ABOUT, TARGET)
			await vi.advanceTimersByTimeAsync(10)
		}

		expect(fetch).toHaveBeenCalledTimes(10)

		// The minute counts from the first of the last 10, not from the last try.
		await vi.advanceTimersByTimeAsync(59_100)
		await report(new Error('later'), ABOUT, TARGET)
		expect(fetch).toHaveBeenCalledTimes(11)
	})
})

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Runs the real posthog-js (no SDK stub) so the page-view, page-leave and
// campaign-key behaviour is the SDK's own, observed at `before_send`: what
// these tests collect is what would leave the device.

const SPEC = 'components/infrastructure/fan/web/global/analytics'

interface SentEvent {
	event: string
	properties: Record<string, unknown>
	$set?: Record<string, unknown>
	$set_once?: Record<string, unknown>
}

const sent: SentEvent[] = []

vi.mock('./error-report-filter', async (importOriginal) => {
	const actual = await importOriginal<typeof import('./error-report-filter')>()
	return {
		filterAnalyticsEvent: <T extends object>(
			event: T | null,
			origin: string,
			issuer: string,
		) => {
			const out = actual.filterAnalyticsEvent(event, origin, issuer)
			if (out !== null) sent.push(out as unknown as SentEvent)
			return out
		},
	}
})

const mockConsent = { analytics: true, sessionReplay: false }
// Whether a session is stored on the device when the SDK starts.
let signedIn = false
const mockSession = { hasStoredSession: async () => signedIn }
// Event aggregator handlers by message class name, so a test can publish
// one: each test re-imports the service, and with it a new class object.
const handlers = new Map<string, (message: unknown) => void>()
function publish(message: object): void {
	const handler = handlers.get(message.constructor.name)
	if (!handler) throw new Error(`no subscriber for ${message.constructor.name}`)
	handler(message)
}
function publishNavigationEnd(): void {
	const handler = handlers.get('au:router:navigation-end')
	if (!handler) throw new Error('no subscriber for navigation-end')
	handler({})
}
// A fresh project key per test gives each SDK instance its own storage.
let projectKey = ''

vi.mock('aurelia', async (importOriginal) => {
	const actual = await importOriginal<typeof import('aurelia')>()
	const logger = {
		scopeTo: () => ({
			trace: vi.fn(),
			debug: vi.fn(),
			info: vi.fn(),
			warn: vi.fn(),
			error: vi.fn(),
		}),
	}
	return {
		...actual,
		resolve: vi.fn((token: unknown) => {
			switch ((token as { friendlyName?: string }).friendlyName) {
				case 'ILogger':
					return logger
				case 'IAppConfig':
					return {
						posthogProjectKey: projectKey,
						posthogApiHost: 'https://ph.example.test',
						zitadelIssuer: 'https://auth.example.test',
						internalTrafficUserIds: [],
					}
				case 'IConsentService':
					return mockConsent
				case 'IVisitorSession':
					return mockSession
				case 'IEventAggregator':
					return {
						subscribe: (
							type: { name: string },
							handler: (m: unknown) => void,
						) => {
							handlers.set(type.name, handler)
							return { dispose: () => {} }
						},
					}
				case 'IRouterEvents':
					return {
						subscribe: (name: string, handler: (m: unknown) => void) => {
							handlers.set(name, handler)
							return { dispose: () => {} }
						},
					}
				default:
					return {}
			}
		}),
	}
})

import { RELEASE_ID_META } from '../../../shared/analytics/release-id'
import { Events } from '../../services/analytics-events'
import { SignedOut } from '../../services/events/signed-out'
import { ConsentChanged } from '../consent/consent-changed'
import type { AnalyticsService } from './analytics-service'

// The SDK patches `history.pushState` once and skips an already patched
// method, so each test restores the originals before its SDK starts.
const originalPushState = window.history.pushState
const originalReplaceState = window.history.replaceState
let current: AnalyticsService | null = null
let testIndex = 0

function pageviews(): string[] {
	return sent
		.filter((e) => e.event === '$pageview')
		.map((e) => e.properties.$pathname as string)
}

/** Lets the SDK's deferred page view (one microtask after pushState) run. */
async function settle(): Promise<void> {
	await new Promise((r) => setTimeout(r, 0))
}

/** Opens the app on `path`; the SDK has not been asked to load yet. */
async function open(path: string): Promise<AnalyticsService> {
	window.history.replaceState(null, '', path)
	// posthog-js is loaded outside the module registry, so `resetModules`
	// does not renew its default instance: give each test its own.
	vi.doMock('posthog-js', async () => {
		const actual =
			await vi.importActual<typeof import('posthog-js')>('posthog-js')
		return { default: new actual.PostHog() }
	})
	const { AnalyticsService } = await import('./analytics-service')
	const sut = new AnalyticsService()
	current = sut
	return sut
}

async function start(path: string): Promise<AnalyticsService> {
	const sut = await open(path)
	await sut._waitForInitForTests()
	await settle()
	return sut
}

/**
 * Loads the app anew on the same device: a new SDK instance over the storage
 * the earlier ones left.
 */
async function reload(path: string): Promise<AnalyticsService> {
	vi.resetModules()
	window.history.pushState = originalPushState
	window.history.replaceState = originalReplaceState
	return start(path)
}

const distinctId = (event: SentEvent): unknown => event.properties.distinct_id

/** Every event of `name`, in the order sent. */
const named = (name: string): SentEvent[] =>
	sent.filter((e) => e.event === name)

/** An earlier account used this device and is still known to the SDK. */
async function earlierAccountOnThisDevice(): Promise<void> {
	signedIn = true
	const earlier = await start('/timetable')
	earlier.identify('earlier-account')
	// Its session is gone, without the app ever running a sign-out.
	signedIn = false
	sent.length = 0
}

describe('page views and campaign values (real SDK)', () => {
	beforeEach(async () => {
		sent.length = 0
		handlers.clear()
		mockConsent.analytics = true
		signedIn = false
		sessionStorage.clear()
		projectKey = `phc_test_${testIndex++}`
		// Each test gets a fresh SDK singleton.
		vi.resetModules()
		window.history.pushState = originalPushState
		window.history.replaceState = originalReplaceState
		vi.stubGlobal(
			'fetch',
			vi.fn(async () => new Response('{}', { status: 200 })),
		)
		const g = globalThis as { requestIdleCallback?: unknown }
		delete g.requestIdleCallback
	})

	afterEach(() => {
		// The previous SDK keeps its window listeners (pagehide): silence it.
		;(
			current as unknown as { posthog: { opt_out_capturing(): void } | null }
		)?.posthog?.opt_out_capturing()
		current = null
		vi.restoreAllMocks()
		vi.unstubAllGlobals()
	})

	it('names the release of the page in an error report', async () => {
		const meta = document.createElement('meta')
		meta.name = RELEASE_ID_META
		meta.content = '01a2aaaa-release'
		document.head.append(meta)
		const sut = await start('/welcome')

		sut.captureException(new Error('boom'), {})
		await settle()
		meta.remove()

		expect(named('$exception')[0]?.properties.$release_id).toBe(
			'01a2aaaa-release',
		)
	})

	it(`@spec ${SPEC} "In-app navigation"`, async () => {
		await start('/welcome')

		window.history.pushState(null, '', '/discovery')
		await settle()
		// A query-only change on the same screen is not a page view.
		window.history.pushState(null, '', '/discovery?artists=a1')
		await settle()
		window.history.pushState(null, '', '/timetable')
		await settle()

		expect(pageviews()).toEqual(['/welcome', '/discovery', '/timetable'])
	})

	it(`@spec ${SPEC} "A fan stays on Discovery"`, async () => {
		const sut = await open('/discovery')
		await settle()
		expect(pageviews()).toEqual([])

		document.dispatchEvent(
			new CustomEvent('reveal-mark', { detail: { mark: 'first-name' } }),
		)
		await sut._waitForInitForTests()
		await settle()

		expect(pageviews()).toEqual(['/discovery'])
	})

	it(`@spec ${SPEC} "A screen left before the SDK is ready"`, async () => {
		const sut = await open('/discovery')

		window.history.pushState(null, '', '/timetable')
		publishNavigationEnd()
		await sut._waitForInitForTests()
		await settle()

		expect(pageviews()).toEqual(['/timetable'])
	})

	it(`@spec ${SPEC} "Leaving the app"`, async () => {
		await start('/timetable')

		window.dispatchEvent(new Event('pagehide'))

		const leaves = sent.filter((e) => e.event === '$pageleave')
		expect(leaves).toHaveLength(1)
		expect(leaves[0].properties.$pathname).toBe('/timetable')
	})

	it(`@spec ${SPEC} "A visit ends while kept events are being sent"`, async () => {
		const sut = await open('/welcome')
		sut.capture(Events.ArtistSearch, { query_length: 1, result_count: 1 })
		// A page too busy for an idle slice.
		vi.stubGlobal('requestIdleCallback', vi.fn())
		await (sut as unknown as { init(): Promise<void> }).init()
		expect(named(Events.ArtistSearch)).toEqual([])

		window.dispatchEvent(new Event('pagehide'))

		expect(named(Events.ArtistSearch)).toHaveLength(1)
		// The SDK sends what it holds when the page leaves, so the event has
		// to reach it before the page leave does.
		expect(sent.at(-1)?.event).toBe('$pageleave')
	})

	it(`@spec ${SPEC} "No page views with analytics off"`, async () => {
		mockConsent.analytics = false
		await start('/welcome')

		window.history.pushState(null, '', '/discovery')
		await settle()
		window.dispatchEvent(new Event('pagehide'))

		expect(
			sent.filter((e) => e.event === '$pageview' || e.event === '$pageleave'),
		).toEqual([])
	})

	it(`@spec ${SPEC} "Campaign link with a referral code"`, async () => {
		const sut = await start(
			'/welcome?utm_source=x&utm_campaign=launch&ref=member-a',
		)

		window.history.pushState(null, '', '/discovery')
		await settle()
		// The first campaign is kept on the person: it travels as `$set_once`
		// once the person is known.
		sut.identify('user-1')

		const origin = window.location.origin
		// `$opt_in` is the SDK's record of the opt-in applied at start.
		expect(sent.map((e) => e.event)).toEqual([
			'$opt_in',
			'$pageview',
			'$pageview',
			'$identify',
		])
		expect(sent[1].properties.$current_url).toBe(`${origin}/welcome`)
		for (const event of sent) {
			expect(event.properties).toMatchObject({
				utm_source: 'x',
				utm_campaign: 'launch',
			})
			expect(JSON.stringify(event)).not.toContain('member-a')
		}
		expect(sent[3].$set_once).toMatchObject({
			$initial_utm_source: 'x',
			$initial_utm_campaign: 'launch',
		})
	})

	// The SDK captures the ad click keys itself, as campaign values.
	it.each(['gclid', 'gbraid', 'wbraid', 'twclid'])(
		`@spec ${SPEC} "Ad click" (%s)`,
		async (key) => {
			const sut = await start(`/welcome?${key}=abc123`)

			window.history.pushState(null, '', '/discovery')
			await settle()
			sut.capture('onboarding.started', {})
			sut.identify('user-1')

			expect(named('$pageview')[0].properties.$current_url).toBe(
				`${window.location.origin}/welcome`,
			)
			for (const event of sent) {
				expect(event.properties[key]).toBe('abc123')
			}
			// Kept as the fan's first value.
			expect(named('$identify')[0].$set_once).toMatchObject({
				[`$initial_${key}`]: 'abc123',
			})
		},
	)

	it(`@spec ${SPEC} "No campaign keys"`, async () => {
		await start('/discovery')

		expect(sent.length).toBeGreaterThanOrEqual(1)
		for (const event of sent) {
			// The SDK sends absent campaign keys as null, which PostHog treats
			// as not set: no campaign value is carried.
			const campaignValues = Object.entries(event.properties).filter(
				([k, v]) => k.startsWith('utm_') && v !== null,
			)
			expect(campaignValues).toEqual([])
		}
	})

	it(`@spec ${SPEC} "Analytics turned off and on again"`, async () => {
		const sut = await start('/timetable')

		for (const analytics of [false, true]) {
			mockConsent.analytics = analytics
			publish(new ConsentChanged({ analytics, sessionReplay: false }))
		}
		sent.length = 0
		sut.capture('onboarding.started', {})

		// The opt-out's reset() cleared the SDK's super properties.
		expect(sent.at(-1)?.event).toBe('onboarding.started')
		expect(sent.at(-1)?.properties.display_mode).toBe('browser')
	})

	it('keeps the display mode after a sign-out', async () => {
		// @spec components/infrastructure/fan/web/global/analytics "Analytics turned off and on again"
		const sut = await start('/timetable')

		publish(new SignedOut('signed_out'))
		sent.length = 0
		sut.capture('onboarding.started', {})

		expect(sent.at(-1)?.properties.display_mode).toBe('browser')
	})

	it(`@spec ${SPEC} "Sign-up from a guest visit"`, async () => {
		await earlierAccountOnThisDevice()

		const guest = await reload('/welcome')
		guest.capture('onboarding.started', {})
		const [started] = named('onboarding.started')
		const guestId = distinctId(started)
		expect(guestId).not.toBe('earlier-account')

		// Back from hosted login: the callback identifies the new account.
		const callback = await reload('/auth/callback?code=c&state=s')
		callback.identify('new-account')
		callback.capture('guest.follows.merged', { merged_count: 1 })

		// One `$identify` ties the guest's id to the account.
		const [identify, ...more] = named('$identify')
		expect(more).toEqual([])
		expect(distinctId(identify)).toBe('new-account')
		expect(identify.properties.$anon_distinct_id).toBe(guestId)
		expect(distinctId(named('guest.follows.merged')[0])).toBe('new-account')
		// Nothing of this visit went to the earlier account.
		expect(sent.map(distinctId)).not.toContain('earlier-account')
	})

	it('ties a sign-in as another account while one is still known to the SDK', async () => {
		// @spec components/infrastructure/fan/web/global/analytics "Sign-up from a guest visit"
		signedIn = true
		const sut = await start('/timetable')
		sut.identify('first-account')
		sent.length = 0

		sut.identify('second-account')

		const [identify] = named('$identify')
		expect(distinctId(identify)).toBe('second-account')
		expect(identify.properties.$anon_distinct_id).not.toBe('first-account')
	})

	it(`@spec ${SPEC} "First campaign survives sign-up" (another account still known to the SDK)`, async () => {
		signedIn = true
		const first = await start('/timetable')
		first.identify('first-account')

		const sut = await reload('/welcome?utm_source=x&utm_campaign=launch')
		// The address no longer carries the campaign when the account is known.
		window.history.pushState(null, '', '/timetable')
		await settle()
		sent.length = 0
		sut.identify('second-account')
		sut.capture('onboarding.started', {})

		expect(named('$identify')[0].$set_once).toMatchObject({
			$initial_utm_source: 'x',
			$initial_utm_campaign: 'launch',
		})
		expect(named('onboarding.started')[0].properties).toMatchObject({
			utm_source: 'x',
			utm_campaign: 'launch',
		})
	})

	it('keeps the identity of a signed-in fan who opens the app again', async () => {
		signedIn = true
		const first = await start('/timetable')
		first.identify('fan')

		const again = await reload('/timetable')
		sent.length = 0
		again.capture('onboarding.started', {})

		expect(distinctId(sent.at(-1) as SentEvent)).toBe('fan')
	})

	it(`@spec ${SPEC} "Account deleted"`, async () => {
		signedIn = true
		// The SDK has not loaded yet: deletion runs right after the fresh
		// sign-in returns.
		const sut = await open('/settings/delete-account')
		sut.identify('fan')

		await sut.captureBeforeReset('account.deleted', {})
		publish(new SignedOut('signed_out'))
		sut.capture('onboarding.started', {})

		const [deleted, ...more] = named('account.deleted')
		expect(more).toEqual([])
		expect(distinctId(deleted)).toBe('fan')
		const later = distinctId(named('onboarding.started')[0])
		expect(later).not.toBe('fan')
		expect(named('onboarding.started')[0].properties.$is_identified).toBe(false)
	})

	it(`@spec ${SPEC} "First campaign survives sign-up"`, async () => {
		await earlierAccountOnThisDevice()

		const guest = await reload('/welcome?utm_source=x&utm_campaign=launch')
		window.history.pushState(null, '', '/discovery')
		await settle()
		guest.capture('artist.follow.guest', {
			artist_id: 'a1',
			followed_count: 1,
			source: 'discovery',
		})
		vi.spyOn(document, 'referrer', 'get').mockReturnValue(
			'https://auth.example.test/',
		)
		const callback = await reload('/auth/callback?code=c&state=s')
		callback.identify('new-account')

		const [identify] = named('$identify')
		expect(identify?.$set_once).toMatchObject({
			$initial_utm_source: 'x',
			$initial_utm_campaign: 'launch',
		})
		expect(JSON.stringify(sent)).not.toContain('auth.example.test')
	})

	it(`@spec ${SPEC} "Campaign link with a referral code" (navigated before the SDK loaded)`, async () => {
		const sut = await open(
			'/welcome?utm_source=x&utm_campaign=launch&twclid=abc123&ref=member-a',
		)
		// The fan moves on before the library has loaded.
		window.history.pushState(null, '', '/discovery')
		publishNavigationEnd()

		await sut._waitForInitForTests()
		await settle()
		sut.capture('onboarding.started', {})
		sut.identify('user-1')

		const campaign = {
			utm_source: 'x',
			utm_campaign: 'launch',
			twclid: 'abc123',
		}
		expect(named('onboarding.started')).toHaveLength(1)
		for (const event of sent) {
			expect(event.properties).toMatchObject(campaign)
			expect(JSON.stringify(event)).not.toContain('member-a')
		}
		expect(named('$identify')[0].$set_once).toMatchObject({
			$initial_utm_source: 'x',
			$initial_utm_campaign: 'launch',
			$initial_twclid: 'abc123',
			$initial_current_url: `${window.location.origin}/welcome`,
		})
	})

	it(`@spec ${SPEC} "First campaign survives sign-up" (left for hosted login before the SDK loaded)`, async () => {
		// On Discovery the library waits for the first artist name, so it has
		// not loaded when this page is left.
		await open('/discovery?utm_source=x&utm_campaign=launch')
		vi.spyOn(document, 'referrer', 'get').mockReturnValue(
			'https://auth.example.test/',
		)

		const callback = await reload('/auth/callback?code=c&state=s')
		callback.identify('new-account')

		const [identify] = named('$identify')
		expect(identify.properties).toMatchObject({
			utm_source: 'x',
			utm_campaign: 'launch',
		})
		expect(identify.$set_once).toMatchObject({
			$initial_utm_source: 'x',
			$initial_utm_campaign: 'launch',
		})
		expect(JSON.stringify(sent)).not.toContain('auth.example.test')
	})

	it('sends and keeps no landing campaign with analytics off', async () => {
		// @spec components/infrastructure/fan/web/global/analytics "No page views with analytics off"
		mockConsent.analytics = false
		const sut = await open('/welcome?utm_source=x&utm_campaign=launch')
		window.history.pushState(null, '', '/discovery')

		await sut._waitForInitForTests()
		await settle()
		sut.capture('onboarding.started', {})

		expect(sent).toEqual([])
		expect(JSON.stringify({ ...sessionStorage })).not.toContain('launch')
		expect(JSON.stringify({ ...localStorage })).not.toContain('launch')
	})

	it('names no hosted-login referrer when the SDK first loads on the return', async () => {
		// @spec components/infrastructure/fan/web/global/analytics "First campaign survives sign-up"
		// The fan left for hosted login before the SDK had loaded.
		vi.spyOn(document, 'referrer', 'get').mockReturnValue(
			'https://auth.example.test/ui/v2/login',
		)

		const callback = await start('/auth/callback?code=c&state=s')
		callback.identify('new-account')

		expect(named('$identify')).toHaveLength(1)
		expect(JSON.stringify(sent)).not.toContain('auth.example.test')
	})
})

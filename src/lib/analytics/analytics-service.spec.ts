import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { AppConfig } from '../../config/app-config'
import { Events } from '../../services/analytics-events'

// ── PostHog SDK mock ───────────────────────────────────────────────────────

const posthogStub = {
	init: vi.fn(),
	capture: vi.fn(),
	identify: vi.fn(),
	reset: vi.fn(),
	getFeatureFlag: vi.fn(),
	opt_in_capturing: vi.fn(),
	opt_out_capturing: vi.fn(),
	set_config: vi.fn(),
	register: vi.fn(),
	register_once: vi.fn(),
	register_for_session: vi.fn(),
	get_property: vi.fn(),
	get_distinct_id: vi.fn(),
	captureException: vi.fn(),
	addExceptionStep: vi.fn(),
}

vi.mock('posthog-js', () => ({
	default: posthogStub,
}))
// The bundled session recorder registers itself on `window` when imported.
const recorderImported = vi.fn()
vi.mock('posthog-js/dist/posthog-recorder', () => {
	recorderImported()
	return {}
})

/**
 * Registers the recorder mock again, so the next `import()` of it runs the
 * factory and `recorderImported` records that import. A factory runs once per
 * registration, and a mock's call history is cleared between tests (Vitest 5's
 * `clearMocks` default), so a test that asserts the import happened must have
 * its own registration.
 */
function expectRecorderImportFresh(): void {
	vi.resetModules()
	vi.doMock('posthog-js/dist/posthog-recorder', () => {
		recorderImported()
		return {}
	})
}

// ── OpenTelemetry mock ─────────────────────────────────────────────────────

let activeSpan:
	| {
			spanContext: () => { traceId: string; spanId: string; traceFlags: number }
	  }
	| undefined

function setActiveSpan(traceId: string | undefined): void {
	activeSpan =
		traceId === undefined
			? undefined
			: {
					spanContext: () => ({ traceId, spanId: 'abc', traceFlags: 1 }),
				}
}

vi.mock('@opentelemetry/api', async (importOriginal) => {
	const actual = await importOriginal<typeof import('@opentelemetry/api')>()
	return {
		...actual,
		trace: {
			...actual.trace,
			getActiveSpan: () => activeSpan,
		},
	}
})

// ── Aurelia DI mock ────────────────────────────────────────────────────────

const mockLogger = {
	scopeTo: () => ({
		trace: vi.fn(),
		debug: vi.fn(),
		info: vi.fn(),
		warn: vi.fn(),
		error: vi.fn(),
	}),
}

const mockConfig: { current: Partial<AppConfig> } = {
	current: { posthogProjectKey: 'phc_test_key' },
}

// Default-on opt-out posture: both purposes enabled unless a test opts out.
const mockConsent: { analytics: boolean; sessionReplay: boolean } = {
	analytics: true,
	sessionReplay: true,
}

type ChannelKey = unknown
type Handler = (event: unknown) => void
const eaChannels = new Map<ChannelKey, Set<Handler>>()
const mockEa = {
	subscribe: vi.fn((channel: ChannelKey, handler: Handler) => {
		let set = eaChannels.get(channel)
		if (!set) {
			set = new Set()
			eaChannels.set(channel, set)
		}
		set.add(handler)
		return {
			dispose: () => {
				set?.delete(handler)
			},
		}
	}),
	publish: vi.fn((event: object) => {
		const ctor = event.constructor
		const set = eaChannels.get(ctor)
		if (set) {
			for (const handler of set) handler(event)
		}
	}),
	reset: () => {
		eaChannels.clear()
		mockEa.subscribe.mockClear()
		mockEa.publish.mockClear()
	},
}

// The router's navigation-end subscription; `navigate()` moves the page and
// fires it.
let navigationEnd: (() => void) | null = null
const mockRouterEvents = {
	subscribe: vi.fn((_event: string, handler: () => void) => {
		navigationEnd = handler
		return { dispose: () => (navigationEnd = null) }
	}),
}
function navigate(path: string): void {
	window.history.replaceState(null, '', path)
	navigationEnd?.()
}

vi.mock('aurelia', async (importOriginal) => {
	const actual = await importOriginal<typeof import('aurelia')>()
	return {
		...actual,
		resolve: vi.fn((token: unknown) => {
			const tokenAny = token as { friendlyName?: string }
			switch (tokenAny.friendlyName) {
				case 'ILogger':
					return mockLogger
				case 'IAppConfig':
					return {
						zitadelIssuer: 'https://auth.example.test',
						...mockConfig.current,
					}
				case 'IConsentService':
					return mockConsent
				case 'IVisitorSession':
					return { hasStoredSession: async () => true }
				case 'IEventAggregator':
					return mockEa
				case 'IRouterEvents':
					return mockRouterEvents
				default:
					return {}
			}
		}),
	}
})

import bundledConfig from '../../../public/config.json'
import { AuthStarted } from '../../services/events/auth-started'
import { SignedOut } from '../../services/events/signed-out'
import { ConsentChanged } from '../consent/consent-changed'
import { AnalyticsService } from './analytics-service'

// ── Helpers ────────────────────────────────────────────────────────────────

function stubIdleCallback(): void {
	Object.defineProperty(globalThis, 'requestIdleCallback', {
		configurable: true,
		writable: true,
		value: vi.fn(),
	})
}

/** `register` calls for the internal-traffic marker (not `display_mode`). */
function internalTrafficRegisters(): unknown[][] {
	return posthogStub.register.mock.calls.filter(
		(c) => 'internal_traffic' in (c[0] as object),
	)
}

function clearIdleCallback(): void {
	const g = globalThis as { requestIdleCallback?: unknown }
	delete g.requestIdleCallback
}

describe('AnalyticsService', () => {
	beforeEach(() => {
		posthogStub.init.mockReset()
		posthogStub.capture.mockReset()
		posthogStub.identify.mockReset()
		posthogStub.reset.mockReset()
		posthogStub.getFeatureFlag.mockReset()
		posthogStub.opt_in_capturing.mockReset()
		posthogStub.opt_out_capturing.mockReset()
		posthogStub.set_config.mockReset()
		posthogStub.register.mockReset()
		posthogStub.captureException.mockReset()
		posthogStub.addExceptionStep.mockReset()
		mockConfig.current = {
			posthogProjectKey: 'phc_test_key',
			posthogApiHost: 'https://eu.i.posthog.com',
			internalTrafficUserIds: [],
		}
		mockConsent.analytics = true
		mockConsent.sessionReplay = true
		mockEa.reset()
		setActiveSpan(undefined)
		stubIdleCallback()
		// The path decides when init is scheduled; no test inherits another's.
		window.history.replaceState(null, '', '/')
	})

	afterEach(() => {
		clearIdleCallback()
		vi.restoreAllMocks()
	})

	describe('an app opened on Discovery', () => {
		const idle = () =>
			globalThis.requestIdleCallback as ReturnType<typeof vi.fn>
		const reveal = (mark: string) =>
			document.dispatchEvent(
				new CustomEvent('reveal-mark', { detail: { mark } }),
			)

		beforeEach(() => {
			vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
			window.history.replaceState(null, '', '/discovery')
		})

		afterEach(() => {
			vi.useRealTimers()
		})

		it(`@spec components/infrastructure/fan/web/global/analytics "A fan opens Discovery"`, () => {
			new AnalyticsService()
			reveal('ghosts')
			expect(idle()).not.toHaveBeenCalled()

			reveal('first-name')
			// Before any timer runs: the name started the load, not the deadline.
			expect(idle()).toHaveBeenCalledTimes(1)

			vi.runAllTimers()
			expect(idle()).toHaveBeenCalledTimes(1)
		})

		it(`@spec components/infrastructure/fan/web/global/analytics "The fan leaves Discovery early"`, () => {
			new AnalyticsService()
			navigate('/discovery')
			expect(idle()).not.toHaveBeenCalled()

			navigate('/timetable')
			// Before any timer runs: leaving started the load, not the deadline.
			expect(idle()).toHaveBeenCalledTimes(1)

			vi.advanceTimersByTime(10_000)
			expect(idle()).toHaveBeenCalledTimes(1)
		})

		it(`@spec components/infrastructure/fan/web/global/analytics "Discovery draws no artist name"`, () => {
			new AnalyticsService()

			vi.advanceTimersByTime(9_999)
			expect(idle()).not.toHaveBeenCalled()

			vi.advanceTimersByTime(1)
			expect(idle()).toHaveBeenCalledTimes(1)
		})

		it(`@spec components/infrastructure/fan/web/global/analytics "An error before the first artist name"`, async () => {
			const sut = new AnalyticsService()

			sut.captureException(new Error('early'), {})

			await vi.waitFor(() => expect(posthogStub.init).toHaveBeenCalledTimes(1))
			sut.dispose()
		})

		it(`@spec components/infrastructure/fan/web/global/analytics "An event before the SDK is ready"`, async () => {
			const sut = new AnalyticsService()
			const props = { query_length: 1, result_count: 1 }

			sut.capture(Events.ArtistSearch, props)
			reveal('first-name')
			expect(posthogStub.capture).not.toHaveBeenCalled()

			// The name cleared the deadline; the SDK's loading needs real timers.
			vi.useRealTimers()
			await sut._waitForInitForTests()

			expect(posthogStub.capture).toHaveBeenCalledWith(
				Events.ArtistSearch,
				expect.objectContaining(props),
				undefined,
			)
			sut.dispose()
		})

		it(`@spec components/infrastructure/fan/web/global/analytics "A visit ends before the SDK is ready"`, () => {
			const sut = new AnalyticsService()
			sut.capture(Events.ArtistSearch, { query_length: 1, result_count: 1 })

			window.dispatchEvent(new Event('pagehide'))

			// Leaving neither loads the SDK nor sends what was queued.
			expect(posthogStub.init).not.toHaveBeenCalled()
			expect(posthogStub.capture).not.toHaveBeenCalled()
			expect(idle()).not.toHaveBeenCalled()
			sut.dispose()
		})
	})

	describe('nil-config (disabled) mode', () => {
		it('does not schedule PostHog init when posthogProjectKey is missing', () => {
			mockConfig.current = { posthogProjectKey: undefined }
			const idle = globalThis.requestIdleCallback as ReturnType<typeof vi.fn>

			new AnalyticsService()

			expect(idle).not.toHaveBeenCalled()
			expect(posthogStub.init).not.toHaveBeenCalled()
		})

		it('treats capture() as a no-op when posthogProjectKey is missing', async () => {
			mockConfig.current = { posthogProjectKey: undefined }
			const sut = new AnalyticsService()

			sut.capture(Events.ArtistSearch, { query_length: 7, result_count: 3 })
			await sut._waitForInitForTests()

			expect(posthogStub.init).not.toHaveBeenCalled()
			expect(posthogStub.capture).not.toHaveBeenCalled()
		})

		it('returns the supplied default from getFeatureFlag when disabled', () => {
			mockConfig.current = { posthogProjectKey: undefined }
			const sut = new AnalyticsService()

			expect(sut.getFeatureFlag('new-onboarding', false)).toBe(false)
			expect(sut.getFeatureFlag('experiment-bucket', 'control')).toBe('control')
		})
	})

	describe('default-on (opt-out) mode', () => {
		it('initialises with persistent storage + opt-in by default and replays buffered captures', async () => {
			const sut = new AnalyticsService()

			sut.capture(Events.ConcertDetailViewed, {
				event_id: 'evt-1',
				artist_id: 'art-1',
				source: 'timetable',
			})
			sut.capture(Events.ArtistSearch, { query_length: 3, result_count: 5 })

			expect(posthogStub.capture).not.toHaveBeenCalled()

			await sut._waitForInitForTests()

			// Default-on posture: localStorage+cookie persistence + IP so
			// anonymous funnels survive reloads and merge into the identified
			// profile.
			expect(posthogStub.init).toHaveBeenCalledTimes(1)
			const [key, config] = posthogStub.init.mock.calls[0]
			expect(key).toBe('phc_test_key')
			expect(config).toMatchObject({
				api_host: 'https://eu.i.posthog.com',
				persistence: 'localStorage+cookie',
				ip: true,
				autocapture: false,
				capture_pageview: 'history_change',
				capture_pageleave: true,
			})
			// opt_in_capturing is asserted because a returning user who opted
			// out then back in needs the explicit opt-in.
			expect(posthogStub.opt_in_capturing).toHaveBeenCalled()

			// Both buffered events flush in insertion order.
			expect(posthogStub.capture).toHaveBeenCalledTimes(2)
			expect(posthogStub.capture.mock.calls[0][0]).toBe(
				Events.ConcertDetailViewed,
			)
			expect(posthogStub.capture.mock.calls[1][0]).toBe(Events.ArtistSearch)
		})

		it('removes the query of the current address before an event leaves the device', async () => {
			// @spec components/infrastructure/fan/web/global/analytics "Event on a referral link"
			const sut = new AnalyticsService()
			await sut._waitForInitForTests()

			const [, config] = posthogStub.init.mock.calls[0]
			const beforeSend = (config as { before_send?: unknown }).before_send
			expect(beforeSend).toBeTypeOf('function')
			const origin = window.location.origin
			const sent = (
				beforeSend as (e: unknown) => {
					properties: Record<string, unknown>
				} | null
			)({
				event: 'concert_detail_viewed',
				properties: {
					$current_url: `${origin}/concerts/e-1?ref=member-a`,
				},
			})
			expect(sent?.properties.$current_url).toBe(`${origin}/concerts/e-1`)
		})

		it('initialises opted-out (memory-only, no capture) when analytics is opted out at boot', async () => {
			// @spec components/infrastructure/fan/web/global/analytics "Analytics off"
			mockConsent.analytics = false
			const sut = new AnalyticsService()
			await sut._waitForInitForTests()

			const [, config] = posthogStub.init.mock.calls[0]
			expect(config).toMatchObject({ persistence: 'memory', ip: false })
			// Opted out: suppress capture entirely.
			expect(posthogStub.opt_out_capturing).toHaveBeenCalled()
			expect(posthogStub.opt_in_capturing).not.toHaveBeenCalled()
		})

		it('hands the reveal-timing event only to an SDK that is opted out when analytics is off', async () => {
			// @spec components/infrastructure/fan/web/route/discovery "Analytics off"
			mockConsent.analytics = false
			const sut = new AnalyticsService()

			sut.capture(Events.DiscoveryReveal, {
				entry: 'page_load',
				path: 'top',
				seed_count: 0,
				ghosts_ms: 100,
				first_name_ms: 400,
				all_names_ms: 800,
			})
			await sut._waitForInitForTests()

			// The opted-out SDK drops every capture; opt-out is applied before the
			// buffered reveal event is replayed into it.
			expect(posthogStub.opt_out_capturing).toHaveBeenCalled()
			expect(posthogStub.opt_in_capturing).not.toHaveBeenCalled()
			const revealCall = posthogStub.capture.mock.calls.findIndex(
				(c) => c[0] === Events.DiscoveryReveal,
			)
			expect(revealCall).toBeGreaterThanOrEqual(0)
			expect(
				posthogStub.opt_out_capturing.mock.invocationCallOrder[0],
			).toBeLessThan(posthogStub.capture.mock.invocationCallOrder[revealCall])
		})

		it('hands the frame-timing event only to an SDK that is opted out when analytics is off', async () => {
			// @spec components/infrastructure/fan/web/route/discovery "Analytics off"
			mockConsent.analytics = false
			const sut = new AnalyticsService()

			sut.capture(Events.DiscoveryFrames, {
				frames: 600,
				interval_p50_ms: 16.7,
				interval_p95_ms: 33.4,
				longest_ms: 120,
				over_50ms: 2,
				bubbles: 50,
				names_off_main_thread: true,
			})
			await sut._waitForInitForTests()

			expect(posthogStub.opt_out_capturing).toHaveBeenCalled()
			expect(posthogStub.opt_in_capturing).not.toHaveBeenCalled()
			const framesCall = posthogStub.capture.mock.calls.findIndex(
				(c) => c[0] === Events.DiscoveryFrames,
			)
			expect(framesCall).toBeGreaterThanOrEqual(0)
			expect(
				posthogStub.opt_out_capturing.mock.invocationCallOrder[0],
			).toBeLessThan(posthogStub.capture.mock.invocationCallOrder[framesCall])
		})

		it('severs the identity link when the user signs out', async () => {
			const sut = new AnalyticsService()
			await sut._waitForInitForTests()
			sut.identify('user-1')

			mockEa.publish(new SignedOut('signed_out'))

			expect(posthogStub.reset).toHaveBeenCalledOnce()
			sut.dispose()
		})

		it('keeps an opted-out fan opted out after signing out', async () => {
			mockConsent.analytics = false
			const sut = new AnalyticsService()
			await sut._waitForInitForTests()
			posthogStub.opt_out_capturing.mockReset()

			mockEa.publish(new SignedOut('signed_out'))

			// reset() clears the SDK's consent; the opt-out is reapplied after it.
			expect(posthogStub.opt_out_capturing).toHaveBeenCalledOnce()
			expect(posthogStub.reset.mock.invocationCallOrder.at(-1)).toBeLessThan(
				posthogStub.opt_out_capturing.mock.invocationCallOrder[0],
			)
			sut.dispose()
		})

		// @spec stories/sign-up-or-sign-in "Sign-in from the landing page"
		it('reports each start of sign-up or sign-in with its source', async () => {
			const sut = new AnalyticsService()
			await sut._waitForInitForTests()

			mockEa.publish(new AuthStarted('sign_up', 'my_artists_prompt'))
			mockEa.publish(new AuthStarted('sign_in', 'welcome'))
			// A start without a source (the admin app's) is not reported.
			mockEa.publish(new AuthStarted('sign_in', undefined))

			expect(posthogStub.capture.mock.calls.map(([n, p]) => [n, p])).toEqual([
				[Events.AuthStarted, { kind: 'sign_up', source: 'my_artists_prompt' }],
				[Events.AuthStarted, { kind: 'sign_in', source: 'welcome' }],
			])
			sut.dispose()
		})

		it('keeps a start from before the SDK loaded and sends it with its time on load', async () => {
			// @spec stories/sign-up-or-sign-in "Started before analytics loaded"
			const now = vi
				.spyOn(Date, 'now')
				.mockReturnValue(Date.UTC(2026, 9, 25, 1, 2, 3))
			const sut = new AnalyticsService()

			// The page leaves right after; the start waits in the tab's storage.
			mockEa.publish(new AuthStarted('sign_in', 'welcome'))
			expect(
				sessionStorage.getItem('analytics:pending-auth-start'),
			).not.toBeNull()

			await sut._waitForInitForTests()

			expect(posthogStub.capture).toHaveBeenCalledWith(
				Events.AuthStarted,
				expect.objectContaining({ kind: 'sign_in', source: 'welcome' }),
				{ timestamp: new Date(Date.UTC(2026, 9, 25, 1, 2, 3)) },
			)
			expect(sessionStorage.getItem('analytics:pending-auth-start')).toBeNull()
			now.mockRestore()
			sut.dispose()
		})

		it('keeps no start from before the SDK loaded when analytics is off', async () => {
			// @spec stories/sign-up-or-sign-in "Analytics off"
			mockConsent.analytics = false
			const sut = new AnalyticsService()

			mockEa.publish(new AuthStarted('sign_up', 'settings'))

			expect(sessionStorage.getItem('analytics:pending-auth-start')).toBeNull()
			await sut._waitForInitForTests()
			expect(
				posthogStub.capture.mock.calls.map(([name]) => name),
			).not.toContain(Events.AuthStarted)
			sut.dispose()
		})

		it('drops events buffered before init when the user signs out', async () => {
			// @spec components/infrastructure/fan/web/global/analytics "Signing out before the SDK is ready"
			const sut = new AnalyticsService()
			sut.capture(Events.ArtistSearch, { query_length: 3, result_count: 1 })

			mockEa.publish(new SignedOut('signed_out'))
			await sut._waitForInitForTests()

			expect(
				posthogStub.capture.mock.calls.map(([name]) => name),
			).not.toContain(Events.ArtistSearch)
			sut.dispose()
		})

		it('replays the pre-init queue in idle slices, keeping the order', async () => {
			const sut = new AnalyticsService()
			sut.capture(Events.ArtistSearch, { query_length: 1, result_count: 1 })
			sut.capture(Events.ArtistSearch, { query_length: 2, result_count: 1 })
			sut.capture(Events.ArtistSearch, { query_length: 3, result_count: 1 })
			await sut._waitForInitForTests()

			// Install the idle scheduler only for the replay: one event per slice.
			const slices: ((d: { timeRemaining(): number }) => void)[] = []
			vi.stubGlobal('requestIdleCallback', (cb: (typeof slices)[number]) => {
				slices.push(cb)
			})
			try {
				posthogStub.capture.mockClear()
				;(sut as unknown as { queue: unknown[] }).queue.push(
					...[4, 5].map((n) => ({
						name: Events.ArtistSearch,
						props: { query_length: n, result_count: 1 },
					})),
				)
				;(sut as unknown as { flushQueue(): void }).flushQueue()
				// A capture during the replay queues behind it.
				sut.capture(Events.ArtistSearch, { query_length: 6, result_count: 1 })
				expect(posthogStub.capture).not.toHaveBeenCalled()

				const noTime = { timeRemaining: () => 0 }
				while (slices.length > 0) slices.shift()?.(noTime)

				const lengths = posthogStub.capture.mock.calls.map(
					(c) => (c[1] as { query_length: number }).query_length,
				)
				expect(lengths).toEqual([4, 5, 6])
				// Drained: the next capture goes straight to the SDK.
				sut.capture(Events.ArtistSearch, { query_length: 7, result_count: 1 })
				expect(posthogStub.capture).toHaveBeenCalledTimes(4)
			} finally {
				vi.unstubAllGlobals()
				sut.dispose()
			}
		})

		// @spec stories/sign-up-or-sign-in "Sign-in from the landing page"
		it('sends a start at once while the pre-init queue is still replaying', async () => {
			const sut = new AnalyticsService()
			await sut._waitForInitForTests()

			// A busy page: the replay's next idle slice has not run yet.
			const slices: ((d: { timeRemaining(): number }) => void)[] = []
			vi.stubGlobal('requestIdleCallback', (cb: (typeof slices)[number]) => {
				slices.push(cb)
			})
			try {
				posthogStub.capture.mockClear()
				;(sut as unknown as { queue: unknown[] }).queue.push({
					name: Events.ArtistSearch,
					props: { query_length: 1, result_count: 1 },
				})
				;(sut as unknown as { flushQueue(): void }).flushQueue()

				mockEa.publish(new AuthStarted('sign_in', 'welcome'))

				// The queue goes first, then the start, sent without batching:
				// the page leaves for hosted login before another slice runs.
				expect(
					posthogStub.capture.mock.calls.map(([n, , o]) => [n, o]),
				).toEqual([
					[Events.ArtistSearch, undefined],
					[Events.AuthStarted, { send_instantly: true }],
				])
				// The pending slice finds nothing left to replay.
				slices.shift()?.({ timeRemaining: () => 0 })
				expect(posthogStub.capture).toHaveBeenCalledTimes(2)
				sut.capture(Events.ArtistSearch, { query_length: 2, result_count: 1 })
				expect(posthogStub.capture).toHaveBeenCalledTimes(3)
			} finally {
				vi.unstubAllGlobals()
				sut.dispose()
			}
		})

		it('sends the kept events at once when the page is hidden', async () => {
			// @spec components/infrastructure/fan/web/global/analytics "A visit ends while kept events are being sent"
			const sut = new AnalyticsService()
			await sut._waitForInitForTests()
			// A busy page: no idle slice runs.
			vi.stubGlobal('requestIdleCallback', vi.fn())
			const visibility = vi.spyOn(document, 'visibilityState', 'get')
			try {
				posthogStub.capture.mockClear()
				;(sut as unknown as { queue: unknown[] }).queue.push({
					name: Events.ArtistSearch,
					props: { query_length: 1, result_count: 1 },
				})
				;(sut as unknown as { flushQueue(): void }).flushQueue()

				visibility.mockReturnValue('visible')
				document.dispatchEvent(new Event('visibilitychange'))
				expect(posthogStub.capture).not.toHaveBeenCalled()

				visibility.mockReturnValue('hidden')
				document.dispatchEvent(new Event('visibilitychange'))
				window.dispatchEvent(new Event('pagehide'))
				// Once, and without batching: the SDK's batch would wait for a
				// timer that a phone may never let run.
				expect(
					posthogStub.capture.mock.calls.map(([n, , o]) => [n, o]),
				).toEqual([[Events.ArtistSearch, { send_instantly: true }]])
			} finally {
				visibility.mockRestore()
				vi.unstubAllGlobals()
				sut.dispose()
			}
		})

		it('warns and drops excess events when the pre-init queue overflows 100 entries', async () => {
			// @spec components/infrastructure/fan/web/global/analytics "More than 100 events before the SDK is ready"
			const warn = vi.fn()
			const scopedLogger = {
				trace: vi.fn(),
				debug: vi.fn(),
				info: vi.fn(),
				warn,
				error: vi.fn(),
			}
			mockLogger.scopeTo = () => scopedLogger

			const sut = new AnalyticsService()

			for (let i = 0; i < 150; i++) {
				sut.capture(Events.ArtistSearch, { query_length: i, result_count: 1 })
			}

			await sut._waitForInitForTests()

			expect(
				posthogStub.capture.mock.calls.map(
					([, props]) => (props as { query_length: number }).query_length,
				),
			).toEqual(Array.from({ length: 100 }, (_, i) => i))
			expect(warn).toHaveBeenCalledTimes(1)
			expect(warn.mock.calls[0][0]).toMatch(/overflow/i)
		})

		it('injects trace_id from the active OTel span into capture properties', async () => {
			const sut = new AnalyticsService()
			await sut._waitForInitForTests()

			setActiveSpan('00112233445566778899aabbccddeeff')

			sut.capture(Events.ArtistSearch, { query_length: 4, result_count: 2 })

			expect(posthogStub.capture).toHaveBeenCalledTimes(1)
			const [name, props] = posthogStub.capture.mock.calls[0]
			expect(name).toBe(Events.ArtistSearch)
			expect(props).toMatchObject({
				query_length: 4,
				result_count: 2,
				trace_id: '00112233445566778899aabbccddeeff',
			})
		})

		it('omits trace_id when no OTel span is active', async () => {
			const sut = new AnalyticsService()
			await sut._waitForInitForTests()

			setActiveSpan(undefined)

			sut.capture(Events.ArtistSearch, { query_length: 7, result_count: 3 })

			expect(posthogStub.capture).toHaveBeenCalledTimes(1)
			const [, props] = posthogStub.capture.mock.calls[0]
			expect(props).not.toHaveProperty('trace_id')
			expect(props).toMatchObject({ query_length: 7, result_count: 3 })
		})
	})

	describe('identify — anonymous→identified merge', () => {
		it('identifies by default (not opted out) without a preceding reset() so anonymous history merges', async () => {
			mockConsent.analytics = true
			const sut = new AnalyticsService()
			await sut._waitForInitForTests()

			sut.identify('user-123', { plan: 'pro' })

			// Merge contract: identify is called and NO reset() precedes it.
			expect(posthogStub.identify).toHaveBeenCalledTimes(1)
			expect(posthogStub.identify).toHaveBeenCalledWith('user-123', {
				plan: 'pro',
			})
			expect(posthogStub.reset).not.toHaveBeenCalled()
		})

		it('suppresses identify when analytics is opted out', async () => {
			mockConsent.analytics = false
			const sut = new AnalyticsService()
			await sut._waitForInitForTests()

			sut.identify('user-123', { plan: 'pro' })

			// Opted out: no identity link may be created.
			expect(posthogStub.identify).not.toHaveBeenCalled()
		})

		it('replays a pre-init identify after the SDK loads exactly once (no reset)', async () => {
			mockConsent.analytics = true
			const sut = new AnalyticsService()

			// identify fires BEFORE init resolves.
			sut.identify('user-xyz')

			expect(posthogStub.identify).not.toHaveBeenCalled()

			await sut._waitForInitForTests()

			expect(posthogStub.identify).toHaveBeenCalledTimes(1)
			expect(posthogStub.identify).toHaveBeenCalledWith('user-xyz', undefined)
			expect(posthogStub.reset).not.toHaveBeenCalled()
		})
	})

	describe('internal-traffic tagging', () => {
		it('tags an allowlisted user: internal_traffic person property + register super-property', async () => {
			mockConfig.current = {
				...mockConfig.current,
				internalTrafficUserIds: ['staff-1', 'staff-2'],
			}
			const sut = new AnalyticsService()
			await sut._waitForInitForTests()

			sut.identify('staff-2', { plan: 'pro' })

			// Person-level: identify carries internal_traffic alongside the
			// original (sanitized) properties.
			expect(posthogStub.identify).toHaveBeenCalledTimes(1)
			expect(posthogStub.identify).toHaveBeenCalledWith('staff-2', {
				plan: 'pro',
				internal_traffic: true,
			})
			// Event-level: super-property stamps every future capture.
			expect(internalTrafficRegisters()).toHaveLength(1)
			expect(posthogStub.register).toHaveBeenCalledWith({
				internal_traffic: true,
			})
			// Merge contract preserved — no reset() on the identify path.
			expect(posthogStub.reset).not.toHaveBeenCalled()
		})

		it('tags an allowlisted user with no identify properties', async () => {
			mockConfig.current = {
				...mockConfig.current,
				internalTrafficUserIds: ['staff-1'],
			}
			const sut = new AnalyticsService()
			await sut._waitForInitForTests()

			sut.identify('staff-1')

			expect(posthogStub.identify).toHaveBeenCalledWith('staff-1', {
				internal_traffic: true,
			})
			expect(posthogStub.register).toHaveBeenCalledWith({
				internal_traffic: true,
			})
		})

		it('does NOT tag a non-internal user (id absent from a populated allowlist)', async () => {
			mockConfig.current = {
				...mockConfig.current,
				internalTrafficUserIds: ['staff-1', 'staff-2'],
			}
			const sut = new AnalyticsService()
			await sut._waitForInitForTests()

			sut.identify('user-123', { plan: 'pro' })

			// Normal user: identify carries only the original props, no marker.
			expect(posthogStub.identify).toHaveBeenCalledTimes(1)
			expect(posthogStub.identify).toHaveBeenCalledWith('user-123', {
				plan: 'pro',
			})
			expect(internalTrafficRegisters()).toEqual([])
		})

		it('does NOT tag any user when the allowlist is empty', async () => {
			mockConfig.current = { ...mockConfig.current, internalTrafficUserIds: [] }
			const sut = new AnalyticsService()
			await sut._waitForInitForTests()

			sut.identify('user-123')

			expect(posthogStub.identify).toHaveBeenCalledWith('user-123', undefined)
			expect(internalTrafficRegisters()).toEqual([])
		})

		it('treats a missing internalTrafficUserIds config field as empty (no crash, no tagging)', async () => {
			// Simulate the loader default: a `config.json` without the field is
			// normalised to an empty array, so the service must not crash and
			// must not tag anyone.
			mockConfig.current = {
				posthogProjectKey: 'phc_test_key',
				posthogApiHost: 'https://eu.i.posthog.com',
				internalTrafficUserIds: [],
			}
			const sut = new AnalyticsService()
			await sut._waitForInitForTests()

			expect(() => sut.identify('user-123')).not.toThrow()
			expect(posthogStub.identify).toHaveBeenCalledWith('user-123', undefined)
			expect(internalTrafficRegisters()).toEqual([])
		})

		it('tags a pre-init (buffered) identify for an internal user once the SDK loads', async () => {
			mockConfig.current = {
				...mockConfig.current,
				internalTrafficUserIds: ['staff-1'],
			}
			const sut = new AnalyticsService()

			// identify fires BEFORE init resolves — the marker must survive the
			// buffered/replay path.
			sut.identify('staff-1', { plan: 'pro' })
			expect(posthogStub.identify).not.toHaveBeenCalled()

			await sut._waitForInitForTests()

			expect(posthogStub.identify).toHaveBeenCalledTimes(1)
			expect(posthogStub.identify).toHaveBeenCalledWith('staff-1', {
				plan: 'pro',
				internal_traffic: true,
			})
			expect(posthogStub.register).toHaveBeenCalledWith({
				internal_traffic: true,
			})
			expect(posthogStub.reset).not.toHaveBeenCalled()
		})
	})

	describe('opt-out / opt-in transitions', () => {
		it('opts out: suppresses capture, reverts to memory, drops IP, and resets()', async () => {
			mockConsent.analytics = true
			const sut = new AnalyticsService()
			await sut._waitForInitForTests()

			posthogStub.set_config.mockReset()
			posthogStub.opt_out_capturing.mockReset()
			posthogStub.reset.mockReset()

			mockConsent.analytics = false
			mockEa.publish(
				new ConsentChanged({ analytics: false, sessionReplay: true }),
			)

			expect(posthogStub.opt_out_capturing).toHaveBeenCalledTimes(1)
			const memoryCall = posthogStub.set_config.mock.calls.find(
				(c) => (c[0] as { persistence?: string }).persistence === 'memory',
			)
			expect(memoryCall?.[0]).toMatchObject({
				persistence: 'memory',
				ip: false,
			})
			// reset() severs the identity link on opt-out. It also clears the
			// SDK's consent, so it must run before the opt-out.
			expect(posthogStub.reset).toHaveBeenCalledTimes(1)
			expect(posthogStub.reset.mock.invocationCallOrder[0]).toBeLessThan(
				posthogStub.opt_out_capturing.mock.invocationCallOrder[0],
			)
		})

		it('re-enables: opt_in + persistent storage + identify (no reset)', async () => {
			// Start opted out, then opt back in.
			mockConsent.analytics = false
			const sut = new AnalyticsService()
			await sut._waitForInitForTests()

			// A fresh identify arrives after re-enabling (UserHydrationTask is
			// re-run, or identify is called once analytics is back on).
			posthogStub.opt_in_capturing.mockReset()
			posthogStub.set_config.mockReset()
			posthogStub.identify.mockReset()
			posthogStub.reset.mockReset()

			mockConsent.analytics = true
			mockEa.publish(
				new ConsentChanged({ analytics: true, sessionReplay: true }),
			)
			sut.identify('user-abc')

			expect(posthogStub.opt_in_capturing).toHaveBeenCalledTimes(1)
			const persistCall = posthogStub.set_config.mock.calls.find(
				(c) =>
					(c[0] as { persistence?: string }).persistence ===
					'localStorage+cookie',
			)
			expect(persistCall?.[0]).toMatchObject({
				persistence: 'localStorage+cookie',
				ip: true,
			})
			expect(posthogStub.identify).toHaveBeenCalledWith('user-abc', undefined)
			// No reset() on the re-enable identify path — merge semantics.
			expect(posthogStub.reset).not.toHaveBeenCalled()
		})
	})

	it('starts the SDK without its survey script, which the app does not use', async () => {
		const sut = new AnalyticsService()
		await sut._waitForInitForTests()

		expect(posthogStub.init.mock.calls[0][1]).toMatchObject({
			disable_surveys: true,
		})
	})

	describe('session replay', () => {
		const SPEC = 'components/infrastructure/fan/web/global/analytics'

		function initConfig(): Record<string, unknown> {
			return posthogStub.init.mock.calls[0][1] as Record<string, unknown>
		}

		function lastRecordingSetting(): boolean | undefined {
			const calls = posthogStub.set_config.mock.calls.filter(
				(c) => 'disable_session_recording' in (c[0] as object),
			)
			return (calls.at(-1)?.[0] as { disable_session_recording?: boolean })
				?.disable_session_recording
		}

		it(`@spec ${SPEC} "Masked text"`, async () => {
			const sut = new AnalyticsService()
			await sut._waitForInitForTests()

			expect(initConfig()).toMatchObject({
				disable_session_recording: false,
				// Console logs bypass masking.
				enable_recording_console_log: false,
				session_recording: {
					maskAllInputs: true,
					maskInputOptions: { password: true },
					maskTextSelector: '*',
				},
			})
			// Hidden inputs are recorded even with maskAllInputs, so they are
			// blocked.
			const { blockSelector } = initConfig().session_recording as {
				blockSelector: string
			}
			expect(blockSelector.split(', ')).toContain('input[type="hidden"]')
			// Text carried in attributes is masked too; layout attributes and
			// addresses on other origins are kept.
			const { maskAttributeFn } = initConfig().session_recording as {
				maskAttributeFn: (name: string, value: string) => string
			}
			expect(maskAttributeFn('aria-label', 'Unfollow Artist A')).toBe(
				'*****************',
			)
			for (const name of ['title', 'alt', 'placeholder']) {
				expect(maskAttributeFn(name, 'Artist A')).toBe('********')
			}
			expect(maskAttributeFn('class', '[ card ] flow')).toBe('[ card ] flow')
			const origin = window.location.origin
			expect(maskAttributeFn('href', `${origin}/welcome?ref=member-a`)).toBe(
				`${origin}/welcome`,
			)
			expect(maskAttributeFn('src', 'https://img.example.test/a.png?w=1')).toBe(
				'https://img.example.test/a.png?w=1',
			)
		})

		it(`@spec ${SPEC} "Screen that is never recorded"`, async () => {
			const sut = new AnalyticsService()
			await sut._waitForInitForTests()

			const options = initConfig().session_recording as {
				blockSelector: string
				maskCapturedNetworkRequestFn: (r: { name: string }) => {
					name: string
				}
			}
			const blocked = options.blockSelector.split(', ')
			for (const screen of [
				'checkout-route',
				'new-lottery-entry-route',
				'lottery-entries-route',
				'identity-verification-callback-route',
				'settings-route',
				'passkeys-route',
			]) {
				expect(blocked).toContain(screen)
			}
			// The selector is valid CSS and matches a route element.
			const host = document.createElement('div')
			host.innerHTML =
				'<checkout-route></checkout-route><timetable-route></timetable-route>'
			expect(
				[...host.querySelectorAll(options.blockSelector)].map(
					(e) => e.localName,
				),
			).toEqual(['checkout-route'])
			// Addresses in a recording follow the query-string rule.
			const origin = window.location.origin
			expect(
				options.maskCapturedNetworkRequestFn({
					name: `${origin}/welcome?ref=member-a`,
				}).name,
			).toBe(`${origin}/welcome`)
		})

		it('stops recording on a screen that is never recorded and resumes after it', async () => {
			// @spec components/infrastructure/fan/web/global/analytics "Screen that is never recorded"
			navigate('/timetable')
			const sut = new AnalyticsService()
			await sut._waitForInitForTests()
			expect(initConfig()).toMatchObject({ disable_session_recording: false })

			for (const path of [
				'/concerts/e-1/checkout',
				'/concerts/e-1/lottery-entries/new',
				'/concerts/e-1/lottery-entries',
				'/concerts/e-1/resale-entries/new',
				'/verify/callback',
				'/settings',
				'/settings/passkeys',
			]) {
				navigate('/timetable')
				navigate(path)
				expect(lastRecordingSetting()).toBe(true)
			}
			navigate('/concerts/e-1')
			expect(lastRecordingSetting()).toBe(false)
			sut.dispose()
		})

		it('does not start recording when the app opens on a screen never recorded', async () => {
			navigate('/concerts/e-1/checkout')
			const sut = new AnalyticsService()
			await sut._waitForInitForTests()

			expect(initConfig()).toMatchObject({ disable_session_recording: true })
			sut.dispose()
			navigate('/')
		})

		it('does not reconfigure the SDK when the posture stays the same', async () => {
			navigate('/timetable')
			const sut = new AnalyticsService()
			await sut._waitForInitForTests()
			posthogStub.set_config.mockReset()

			navigate('/discovery')

			expect(posthogStub.set_config).not.toHaveBeenCalled()
			sut.dispose()
		})

		it(`@spec ${SPEC} "Session replay off"`, async () => {
			// @spec components/infrastructure/fan/web/route/settings "User disables session replay but keeps event analytics"
			// The SDK half: recording stops, events and the identity stay. That
			// the Settings toggle publishes this event is checked in
			// test/routes/settings-route.spec.ts.
			const sut = new AnalyticsService()
			await sut._waitForInitForTests()
			posthogStub.set_config.mockReset()
			posthogStub.opt_out_capturing.mockReset()
			posthogStub.reset.mockReset()

			mockConsent.sessionReplay = false
			mockEa.publish(
				new ConsentChanged({ analytics: true, sessionReplay: false }),
			)

			expect(lastRecordingSetting()).toBe(true)
			// Events are still sent and the identity is kept.
			expect(posthogStub.opt_out_capturing).not.toHaveBeenCalled()
			expect(posthogStub.reset).not.toHaveBeenCalled()
			sut.capture(Events.ArtistSearch, { query_length: 1, result_count: 0 })
			const [name, props] = posthogStub.capture.mock.calls[0]
			expect(name).toBe(Events.ArtistSearch)
			expect(props).toMatchObject({ query_length: 1 })
		})

		it('does not record at boot when Session replay is off', async () => {
			mockConsent.sessionReplay = false
			const sut = new AnalyticsService()
			await sut._waitForInitForTests()

			expect(initConfig()).toMatchObject({ disable_session_recording: true })
		})

		it('stops recording when Analytics is turned off', async () => {
			const sut = new AnalyticsService()
			await sut._waitForInitForTests()
			posthogStub.set_config.mockReset()

			mockConsent.analytics = false
			mockEa.publish(
				new ConsentChanged({ analytics: false, sessionReplay: true }),
			)

			expect(lastRecordingSetting()).toBe(true)
		})

		it('starts recording when Session replay is turned back on', async () => {
			expectRecorderImportFresh()
			mockConsent.sessionReplay = false
			const sut = new AnalyticsService()
			await sut._waitForInitForTests()
			posthogStub.set_config.mockReset()

			mockConsent.sessionReplay = true
			mockEa.publish(
				new ConsentChanged({ analytics: true, sessionReplay: true }),
			)

			// The recorder is loaded from the app's bundle first, so the SDK
			// never fetches its own copy.
			expect(lastRecordingSetting()).toBeUndefined()
			await vi.waitFor(() => expect(lastRecordingSetting()).toBe(false))
			expect(recorderImported).toHaveBeenCalled()
		})

		it('loads the recorder from the bundle before the SDK starts recording', async () => {
			expectRecorderImportFresh()
			const sut = new AnalyticsService()
			await sut._waitForInitForTests()

			expect(recorderImported).toHaveBeenCalled()
			expect(initConfig()).toMatchObject({ disable_session_recording: false })
		})
	})

	describe('display mode', () => {
		it(`@spec components/infrastructure/fan/web/global/analytics "Installed app"`, async () => {
			const matchMedia = vi.spyOn(window, 'matchMedia').mockImplementation(
				(query: string) =>
					({
						matches: query === '(display-mode: standalone)',
						media: query,
						addEventListener: () => {},
						removeEventListener: () => {},
					}) as unknown as MediaQueryList,
			)
			const sut = new AnalyticsService()
			await sut._waitForInitForTests()

			expect(posthogStub.register).toHaveBeenCalledWith({
				display_mode: 'standalone',
			})
			matchMedia.mockRestore()
		})

		it('states a browser tab otherwise', async () => {
			const sut = new AnalyticsService()
			await sut._waitForInitForTests()

			expect(posthogStub.register).toHaveBeenCalledWith({
				display_mode: 'browser',
			})
		})
	})

	describe('release of the app', () => {
		const SPEC = 'components/infrastructure/fan/web/global/analytics'
		const releaseRegisters = () =>
			posthogStub.register.mock.calls.filter(
				(c) => 'release_version' in (c[0] as object),
			)
		/** The properties of an event as the SDK would send it. */
		const sent = (event = '$pageview'): object => {
			const [, config] = posthogStub.init.mock.calls[0]
			const { before_send } = config as {
				before_send: (e: object) => { properties: object }
			}
			return before_send({ event, properties: {} }).properties
		}

		it(`@spec ${SPEC} "Event of a released app"`, async () => {
			mockConfig.current = {
				posthogProjectKey: 'phc_test_key',
				releaseVersion: 'v1.214.0',
			}
			const sut = new AnalyticsService()
			await sut._waitForInitForTests()

			expect(sent()).toEqual({ release_version: 'v1.214.0' })
			// Nothing stored on the device: a super property would outlive the
			// build, and a rolled-back app would state the release it left.
			expect(releaseRegisters()).toEqual([])
		})

		it(`@spec ${SPEC} "Release after analytics is turned off and on again"`, async () => {
			mockConfig.current = {
				posthogProjectKey: 'phc_test_key',
				releaseVersion: 'v1.214.0',
			}
			// The SDK sends its opt-in event, and a page view it still owes, inside
			// `opt_in_capturing`, with the super properties registered by then.
			let superProperties: object = {}
			let statedAtOptIn: object = {}
			posthogStub.register.mockImplementation((properties: object) => {
				superProperties = { ...superProperties, ...properties }
			})
			posthogStub.reset.mockImplementation(() => {
				superProperties = {}
			})
			posthogStub.opt_in_capturing.mockImplementation(() => {
				statedAtOptIn = { ...superProperties, ...sent('$opt_in') }
			})
			const sut = new AnalyticsService()
			await sut._waitForInitForTests()

			mockEa.publish(
				new ConsentChanged({ analytics: false, sessionReplay: true }),
			)
			mockEa.publish(
				new ConsentChanged({ analytics: true, sessionReplay: true }),
			)

			expect(statedAtOptIn).toEqual({
				display_mode: 'browser',
				release_version: 'v1.214.0',
			})
		})

		it(`@spec ${SPEC} "Local build"`, async () => {
			// A local build serves `public/config.json`, which names no release.
			expect(bundledConfig).not.toHaveProperty('releaseVersion')
			const sut = new AnalyticsService()
			await sut._waitForInitForTests()

			expect(sent()).toEqual({})
			expect(releaseRegisters()).toEqual([])
		})
	})

	describe('要配慮 sensitive-property exclusion', () => {
		it(`@spec components/infrastructure/fan/web/global/analytics "A property of a sensitive category"`, async () => {
			const sut = new AnalyticsService()
			await sut._waitForInitForTests()

			// `medical_condition` matches the sensitive denylist. Cast through
			// unknown because the typed catalogue does not declare it — the
			// filter is the last-line defence regardless of types.
			sut.capture(Events.ArtistSearch, {
				query_length: 5,
				result_count: 3,
				medical_condition: 'asthma',
			} as unknown as { query_length: number; result_count: number })

			expect(posthogStub.capture).toHaveBeenCalledTimes(1)
			const [, props] = posthogStub.capture.mock.calls[0]
			expect(props).not.toHaveProperty('medical_condition')
			expect(props).toMatchObject({ query_length: 5, result_count: 3 })
		})

		it(`@spec components/infrastructure/fan/web/global/analytics "A name that only contains the letters of a filtered word"`, async () => {
			const sut = new AnalyticsService()
			await sut._waitForInitForTests()
			const props = {
				images: 'poster',
				page_name: 'timetable',
				message_count: 2,
				trace_source: 'link',
				reunion_tour: true,
			}

			sut.capture(
				Events.ArtistSearch,
				props as unknown as { query_length: number; result_count: number },
			)

			expect(posthogStub.capture.mock.calls[0][1]).toMatchObject(props)
		})

		it(`@spec components/infrastructure/fan/web/global/analytics "A precise age in a longer name"`, async () => {
			const sut = new AnalyticsService()
			await sut._waitForInitForTests()

			sut.capture(Events.ArtistSearch, {
				userAge: 29,
				user_ethnicity: 'x',
			} as unknown as { query_length: number; result_count: number })

			const [, props] = posthogStub.capture.mock.calls[0]
			expect(props).toMatchObject({ userAge_bucket: '25_34' })
			expect(props).not.toHaveProperty('userAge')
			expect(props).not.toHaveProperty('user_ethnicity')
		})

		it(`@spec components/infrastructure/fan/web/global/analytics "A precise age"`, async () => {
			const sut = new AnalyticsService()
			await sut._waitForInitForTests()

			sut.capture(Events.ArtistSearch, {
				query_length: 5,
				result_count: 3,
				age: 29,
			} as unknown as { query_length: number; result_count: number })

			const [, props] = posthogStub.capture.mock.calls[0]
			expect(props).not.toHaveProperty('age')
			expect(props).toMatchObject({ age_bucket: '25_34' })
		})
	})

	describe('error reports', () => {
		const ANALYTICS_SPEC = 'components/infrastructure/fan/web/global/analytics'

		type BeforeSend = (e: unknown) => {
			properties: Record<string, unknown>
		} | null

		async function beforeSend(): Promise<BeforeSend> {
			const sut = new AnalyticsService()
			await sut._waitForInitForTests()
			const [, config] = posthogStub.init.mock.calls[0]
			return (config as { before_send: BeforeSend }).before_send
		}

		it('turns exception autocapture off so every report carries the Error ID', async () => {
			const sut = new AnalyticsService()
			await sut._waitForInitForTests()

			const [, config] = posthogStub.init.mock.calls[0]
			expect(config).toMatchObject({ capture_exceptions: false })
		})

		it(`@spec ${ANALYTICS_SPEC} "Error report on a filtered timetable"`, async () => {
			const send = await beforeSend()
			const origin = window.location.origin

			const sent = send({
				event: '$exception',
				properties: {
					$current_url: `${origin}/timetable?artists=a1,a2&journey=tour&from=welcome&utm_source=x#top`,
					$initial_current_url: `${origin}/timetable?artists=a1`,
				},
			})

			expect(sent?.properties.$current_url).toBe(
				`${origin}/timetable?artists=a1,a2&journey=tour&from=welcome`,
			)
			// Only the current address keeps the filter.
			expect(sent?.properties.$initial_current_url).toBe(`${origin}/timetable`)
		})

		it(`@spec ${ANALYTICS_SPEC} "Error report on a referral link"`, async () => {
			const send = await beforeSend()
			const origin = window.location.origin

			const sent = send({
				event: '$exception',
				properties: {
					$current_url: `${origin}/concerts/e-1?ref=member-a`,
					$initial_current_url: `${origin}/concerts/e-1?ref=member-a`,
					$exception_list: [{ type: 'Error', value: 'at ?ref=member-a' }],
					has_ref: true,
				},
			})

			expect(sent?.properties.$current_url).toBe(`${origin}/concerts/e-1`)
			expect(JSON.stringify(sent)).not.toContain(`${origin}/concerts/e-1?ref`)
			expect(sent?.properties.has_ref).toBe(true)
		})

		it(`@spec ${ANALYTICS_SPEC} "Other events keep the timetable filter out"`, async () => {
			const send = await beforeSend()
			const origin = window.location.origin

			const sent = send({
				event: 'concert_detail_viewed',
				properties: { $current_url: `${origin}/timetable?artists=a1` },
			})

			expect(sent?.properties.$current_url).toBe(`${origin}/timetable`)
		})

		it('redacts tokens in the exception values', async () => {
			const send = await beforeSend()

			const sent = send({
				event: '$exception',
				properties: {
					$exception_list: [
						{ type: 'Error', value: 'Authorization: Bearer abc.def' },
					],
				},
			})

			expect(sent?.properties.$exception_list).toEqual([
				{ type: 'Error', value: 'Authorization: Bearer [REDACTED]' },
			])
		})

		it('returns true when the SDK accepts the report', async () => {
			const sut = new AnalyticsService()
			await sut._waitForInitForTests()
			posthogStub.captureException.mockReturnValue({ uuid: 'u-1' })
			const err = new Error('boom')

			expect(sut.captureException(err, { error_id: 'ERR-1' })).toBe(true)
			expect(posthogStub.captureException).toHaveBeenCalledWith(err, {
				error_id: 'ERR-1',
			})
		})

		it('returns false when the SDK drops the report', async () => {
			const sut = new AnalyticsService()
			await sut._waitForInitForTests()
			posthogStub.captureException.mockReturnValue(undefined)

			expect(sut.captureException(new Error('boom'), {})).toBe(false)
		})

		describe('with analytics off', () => {
			const BANNER_SPEC =
				'components/infrastructure/fan/web/global/error-banner'
			const sendErrorReport = vi.fn()

			beforeEach(() => {
				mockConsent.analytics = false
				mockConfig.current = { ...mockConfig.current, releaseVersion: 'v9.9.9' }
				sendErrorReport.mockReset().mockResolvedValue(true)
				window.__sendErrorReport = sendErrorReport
			})

			afterEach(() => {
				delete window.__sendErrorReport
			})

			it(`@spec ${ANALYTICS_SPEC} "Analytics off" @spec ${BANNER_SPEC} "Error with analytics off"`, async () => {
				const sut = new AnalyticsService()
				await sut._waitForInitForTests()
				const err = new Error('boom')
				const onAccepted = vi.fn()

				expect(
					sut.captureException(
						err,
						{
							error_id: 'ERR-1',
							error_source: 'unhandled_error',
							has_ref: false,
							$trace_id: 't-1',
							$span_id: 's-1',
						},
						onAccepted,
					),
				).toBe(false)

				// Only the error, its source and Error ID, and where to send: no
				// trace ID reaches the sender.
				expect(sendErrorReport).toHaveBeenCalledWith(
					err,
					{ error_source: 'unhandled_error', error_id: 'ERR-1' },
					{
						apiHost: 'https://eu.i.posthog.com',
						projectKey: 'phc_test_key',
						release: 'v9.9.9',
					},
				)
				expect(posthogStub.captureException).not.toHaveBeenCalled()
				await vi.waitFor(() => expect(onAccepted).toHaveBeenCalledOnce())
			})

			it('does not call back when the report is not accepted', async () => {
				sendErrorReport.mockResolvedValue(false)
				const sut = new AnalyticsService()
				const onAccepted = vi.fn()

				sut.captureException(new Error('boom'), {}, onAccepted)

				await sendErrorReport.mock.results[0].value
				expect(onAccepted).not.toHaveBeenCalled()
			})

			it('sends before the SDK has loaded, without waiting for it', () => {
				const sut = new AnalyticsService()

				sut.captureException(new Error('early'), {})

				expect(sendErrorReport).toHaveBeenCalledOnce()
				expect(posthogStub.init).not.toHaveBeenCalled()
			})

			it('sends a report that was queued before analytics was turned off', async () => {
				mockConsent.analytics = true
				const sut = new AnalyticsService()
				posthogStub.init.mockImplementation(() => {})
				const onAccepted = vi.fn()

				sut.captureException(new Error('early'), {}, onAccepted)
				mockConsent.analytics = false
				mockEa.publish(
					new ConsentChanged({ analytics: false, sessionReplay: true }),
				)
				await sut._waitForInitForTests()

				expect(sendErrorReport).toHaveBeenCalledOnce()
				expect(posthogStub.captureException).not.toHaveBeenCalled()
				await vi.waitFor(() => expect(onAccepted).toHaveBeenCalledOnce())
			})

			it(`@spec ${BANNER_SPEC} "Analytics turned on after some steps"`, async () => {
				const sut = new AnalyticsService()
				// One before the SDK has loaded, which would be queued, one after.
				sut.addExceptionStep('timetable', { type: 'navigation' })
				await sut._waitForInitForTests()
				sut.addExceptionStep('events/:id', { type: 'navigation' })

				mockConsent.analytics = true
				mockEa.publish(
					new ConsentChanged({ analytics: true, sessionReplay: true }),
				)
				sut.captureException(new Error('boom'), {})

				expect(posthogStub.addExceptionStep).not.toHaveBeenCalled()
				expect(posthogStub.captureException).toHaveBeenCalledOnce()
			})
		})

		it('returns false in nil-config mode', () => {
			mockConfig.current = { posthogProjectKey: undefined }
			const sut = new AnalyticsService()

			expect(sut.captureException(new Error('boom'), {})).toBe(false)
		})

		it('returns false when the SDK throws', async () => {
			const sut = new AnalyticsService()
			await sut._waitForInitForTests()
			posthogStub.captureException.mockImplementation(() => {
				throw new Error('sdk')
			})

			expect(sut.captureException(new Error('boom'), {})).toBe(false)
		})

		it('queues a report before init, starts init at once, and calls back when accepted', async () => {
			const idle = globalThis.requestIdleCallback as ReturnType<typeof vi.fn>
			const sut = new AnalyticsService()
			posthogStub.captureException.mockReturnValue({ uuid: 'u-1' })
			const onAccepted = vi.fn()

			sut.addExceptionStep('timetable', { type: 'navigation' })
			expect(sut.captureException(new Error('early'), {}, onAccepted)).toBe(
				false,
			)
			// Init does not wait for the idle slot the constructor scheduled.
			expect(idle).toHaveBeenCalledTimes(1)
			await vi.waitFor(() => expect(posthogStub.init).toHaveBeenCalledTimes(1))
			await sut._waitForInitForTests()

			expect(posthogStub.init).toHaveBeenCalledTimes(1)
			expect(posthogStub.addExceptionStep).toHaveBeenCalledWith('timetable', {
				type: 'navigation',
			})
			// The step is queued first, so it is attached to the report.
			expect(
				posthogStub.addExceptionStep.mock.invocationCallOrder[0],
			).toBeLessThan(posthogStub.captureException.mock.invocationCallOrder[0])
			expect(onAccepted).toHaveBeenCalledOnce()
		})

		it('forwards exception steps after init', async () => {
			const sut = new AnalyticsService()
			await sut._waitForInitForTests()

			sut.addExceptionStep('ArtistService/Follow Internal', { type: 'rpc' })

			expect(posthogStub.addExceptionStep).toHaveBeenCalledWith(
				'ArtistService/Follow Internal',
				{ type: 'rpc' },
			)
		})
	})
})

import { I18N } from '@aurelia/i18n'
import { IRouter, type RouteNode } from '@aurelia/router'
import { tasksSettled } from '@aurelia/runtime'
import { createFixture } from '@aurelia/testing'
import { DI, IEventAggregator, INode, Registration } from 'aurelia'
import {
	afterEach,
	beforeEach,
	describe,
	expect,
	it,
	type Mock,
	vi,
} from 'vitest'

import { savePasskeyReturn } from '../../src/adapter/storage/passkey-return-storage'
import { StorageKeys } from '../../src/constants/storage-keys'
import {
	Events,
	IAnalyticsService,
} from '../../src/lib/analytics/analytics-service'
import demoTemplate from '../../src/routes/welcome/welcome-demo-timetable.html?raw'
import { IAnimationPreference } from '../../src/services/animation-preference'
import { createTestContainer } from '../helpers/create-container'
import { createMockAnalytics } from '../helpers/mock-analytics'
import type { createMockI18n } from '../helpers/mock-i18n'
import { createMockRouter } from '../helpers/mock-router'

const mockAnimation = { reducedMotion: false }

const mockIAuthService = DI.createInterface('IAuthService')
const mockIOnboardingService = DI.createInterface('IOnboardingService')
const mockIConcertStore = DI.createInterface('IConcertStore')
const mockIUserStore = DI.createInterface('IUserStore')
const mockIFollowStore = DI.createInterface('IFollowStore')

vi.mock('../../src/services/auth-service', () => ({
	IAuthService: mockIAuthService,
}))

vi.mock('../../src/services/onboarding-service', () => ({
	IOnboardingService: mockIOnboardingService,
}))

vi.mock('../../src/services/concert-store', () => ({
	IConcertStore: mockIConcertStore,
}))

vi.mock('../../src/services/user-store', () => ({
	IUserStore: mockIUserStore,
}))

vi.mock('../../src/services/follow-store', () => ({
	IFollowStore: mockIFollowStore,
}))

// The curated artists come from the runtime configuration; the limits are the
// app's own.
vi.mock('../../src/constants/preview-artists', async (importOriginal) => {
	const ids = ['a1', 'a2', 'a3', 'a4', 'a5', 'a6']
	return {
		...(await importOriginal<
			typeof import('../../src/constants/preview-artists')
		>()),
		getPreviewArtistIds: () => ids,
		getPreviewArtistNameMap: () =>
			new Map(ids.map((id) => [id, `Artist ${id}`])),
	}
})

// The shared language-change utility, spied but kept real, so a test can tell
// the route delegates to it.
vi.mock('../../src/util/change-locale', async (importOriginal) => {
	const actual =
		await importOriginal<typeof import('../../src/util/change-locale')>()
	return { ...actual, changeLocale: vi.fn(actual.changeLocale) }
})
const { changeLocale } = await import('../../src/util/change-locale')

const { WelcomeRoute } = await import('../../src/routes/welcome/welcome-route')
const { TimetableGrid } =
	await import('../../src/components/timetable-grid/timetable-grid')
const { ConcertCard } =
	await import('../../src/components/timetable-grid/concert-card')
const { IPromptCoordinator } =
	await import('../../src/services/prompt-coordinator')

describe('WelcomeRoute', () => {
	let sut: InstanceType<typeof WelcomeRoute>
	let mockAuth: {
		isAuthenticated: boolean
		ready: Promise<void>
		signIn: ReturnType<typeof vi.fn>
	}
	let mockOnboarding: {
		isOnboarding: boolean
	}
	let mockConcert: {
		listByArtists: ReturnType<typeof vi.fn>
		toDateGroups: ReturnType<typeof vi.fn>
	}
	let mockUserStore: {
		clearGuest: ReturnType<typeof vi.fn>
		currentLanguage: string
	}
	let mockFollowStore: { clearGuest: ReturnType<typeof vi.fn> }
	let mockI18n: ReturnType<typeof createMockI18n>
	let mockRouter: ReturnType<typeof createMockRouter>
	let mockAnalytics: ReturnType<typeof createMockAnalytics>
	let host: HTMLElement

	beforeEach(() => {
		mockAnimation.reducedMotion = false
		mockAuth = {
			isAuthenticated: false,
			ready: Promise.resolve(),
			signIn: vi.fn(),
		}
		mockOnboarding = {
			isOnboarding: false,
		}
		mockConcert = {
			listByArtists: vi.fn().mockResolvedValue([]),
			toDateGroups: vi.fn().mockReturnValue([]),
		}
		// The language picker reads its checked state from UserStore's reactive
		// `currentLanguage` projection (no local @observable mirror). On selection
		// changeLocale's guest path calls i18n.setLocale then persists the choice
		// to the single `localStorage['language']` key — no store-owned guest key.
		mockUserStore = {
			clearGuest: vi.fn(),
			currentLanguage: 'ja',
		}
		mockFollowStore = { clearGuest: vi.fn() }
		mockRouter = createMockRouter()
		mockAnalytics = createMockAnalytics()
		host = document.createElement('div')

		const container = createTestContainer(
			Registration.instance(mockIAuthService, mockAuth),
			Registration.instance(mockIOnboardingService, mockOnboarding),
			Registration.instance(mockIConcertStore, mockConcert),
			Registration.instance(mockIUserStore, mockUserStore),
			Registration.instance(mockIFollowStore, mockFollowStore),
			Registration.instance(IRouter, mockRouter),
			Registration.instance(IEventAggregator, {
				publish: vi.fn(),
				subscribe: vi.fn(() => ({ dispose: vi.fn() })),
			}),
			Registration.instance(INode, host),
			Registration.instance(IAnimationPreference, mockAnimation),
			Registration.instance(IAnalyticsService, mockAnalytics),
		)
		container.register(WelcomeRoute)
		sut = container.get(WelcomeRoute)
		// createTestContainer pre-registers its own I18N mock and the first
		// instance registration for a key wins in Aurelia DI, so read back the
		// instance the route actually resolved rather than registering a second.
		mockI18n = container.get(I18N) as ReturnType<typeof createMockI18n>
	})

	afterEach(() => {
		vi.restoreAllMocks()
	})

	describe('the timetable preview', () => {
		const load = () =>
			(sut as unknown as { loadPreviewData(): Promise<void> }).loadPreviewData()

		type Lanes = Record<'home' | 'nearby' | 'away', { artistId: string }[]>

		/** One date row; each lane lists its concerts' artist ids. */
		const row = (
			home: string[],
			nearby: string[] = [],
			away: string[] = [],
		): Lanes => ({
			home: home.map((artistId) => ({ artistId })),
			nearby: nearby.map((artistId) => ({ artistId })),
			away: away.map((artistId) => ({ artistId })),
		})

		/** `n` concerts, shared out among the six curated artists. */
		const concerts = (n: number) =>
			Array.from({ length: n }, (_, i) => `a${(i % 6) + 1}`)

		// @spec components/infrastructure/fan/web/route/welcome "Live concerts from Tokyo"
		it('asks for the curated artists as seen from Tokyo and shows every lane', async () => {
			const rows = [row(['a1', 'a2'], ['a3'], ['a4', 'a5'])]
			mockConcert.toDateGroups.mockReturnValue(rows)

			await load()

			expect(mockConcert.listByArtists).toHaveBeenCalledExactlyOnceWith(
				['a1', 'a2', 'a3', 'a4', 'a5', 'a6'],
				'JP',
				'JP-13',
				expect.any(AbortSignal),
			)
			expect(sut.dateGroups).toEqual(rows)
		})

		// @spec components/infrastructure/fan/web/route/welcome "The rows stop at 30 concerts"
		it('adds no row once the rows hold 30 concerts', async () => {
			const rows = [12, 14, 9, 5].map((n) => row(concerts(n)))
			mockConcert.toDateGroups.mockReturnValue(rows)

			await load()

			expect(sut.dateGroups).toEqual(rows.slice(0, 3))
		})

		// @spec components/infrastructure/fan/web/route/welcome "Too few artists with concerts"
		it.each([
			[4, 0],
			[5, 1],
		])(
			'with concerts of %i curated artists shows %i rows',
			async (artists, shown) => {
				mockConcert.toDateGroups.mockReturnValue([
					row(concerts(6).slice(0, artists)),
				])

				await load()

				expect(sut.dateGroups).toHaveLength(shown)
			},
		)

		// @spec components/infrastructure/fan/web/route/welcome "Unresolved performers are left out"
		it('leaves out a concert whose performer could not be resolved', async () => {
			mockConcert.toDateGroups.mockReturnValue([
				row(['']),
				row(['a1', ''], ['', 'a2'], ['a3', 'a4', 'a5', '']),
			])

			await load()

			expect(sut.dateGroups).toEqual([row(['a1'], ['a2'], ['a3', 'a4', 'a5'])])
		})

		// @spec components/infrastructure/fan/web/route/welcome "No past concert in the demo"
		it('leaves out concerts before today in Japan', async () => {
			vi.useFakeTimers({ toFake: ['Date'] })
			vi.setSystemTime(new Date('2026-12-14T12:00:00+09:00'))
			const on = (year: number, month: number, day: number) => ({
				date: { value: { year, month, day } },
			})
			const past = on(2026, 7, 14)
			const today = on(2026, 12, 14)
			const next = on(2027, 2, 17)
			mockConcert.listByArtists.mockResolvedValue([past, today, next])

			await load()
			vi.useRealTimers()

			expect(mockConcert.toDateGroups.mock.calls[0][0]).toEqual([today, next])
		})
	})

	describe('the matching of the preview', () => {
		// @spec components/infrastructure/fan/web/route/welcome "A visitor sees unmatched cards only"
		it('matches no concert in any lane, and the demo draws no beam', async () => {
			// The demo's own inputs, turned into date rows by the real store.
			const { ConcertStore } = await vi.importActual<
				typeof import('../../src/services/concert-store')
			>('../../src/services/concert-store')
			const { IConcertRpcClient } =
				await import('../../src/adapter/rpc/client/concert-client')
			const store = createTestContainer(
				Registration.instance(mockIAuthService, mockAuth),
				Registration.instance(mockIUserStore, mockUserStore),
				Registration.instance(IConcertRpcClient, {}),
				Registration.instance(IEventAggregator, {
					publish: vi.fn(),
					subscribe: vi.fn(() => ({ dispose: vi.fn() })),
				}),
			).invoke(ConcertStore)
			mockConcert.toDateGroups.mockImplementation(
				store.toDateGroups.bind(store),
			)
			const concert = (artistId: string) => ({
				event: {
					id: { value: `event-${artistId}` },
					seriesId: { value: 's1' },
					localDate: { value: { year: 2099, month: 3, day: 15 } },
					venue: { name: { value: 'Venue' } },
				},
				artists: [{ id: { value: artistId }, name: { value: artistId } }],
				series: { id: { value: 's1' }, title: { value: 'Show' } },
			})
			mockConcert.listByArtists.mockResolvedValue([
				{
					date: { value: { year: 2099, month: 3, day: 15 } },
					home: [concert('a1'), concert('a2')],
					nearby: [concert('a3'), concert('a4')],
					away: [concert('a5'), concert('a6')],
				},
			])

			await (
				sut as unknown as { loadPreviewData(): Promise<void> }
			).loadPreviewData()

			const [day] = sut.dateGroups
			for (const lane of [day.home, day.nearby, day.away]) {
				expect(lane.map((c) => c.matched)).toEqual([false, false])
			}

			// Those rows, in the grid as the demo's own template mounts it.
			const grid = new DOMParser()
				.parseFromString(demoTemplate, 'text/html')
				.querySelector('timetable-grid')
			const fixture = await createFixture(
				grid!.outerHTML,
				class App {
					dateGroups = sut.dateGroups
				},
				[
					TimetableGrid,
					ConcertCard,
					// The date headings are written in the active language.
					Registration.instance(I18N, { getLocale: () => 'ja' }),
					Registration.instance(IPromptCoordinator, {}),
					Registration.instance(IAnalyticsService, mockAnalytics),
				],
			).started
			await tasksSettled()

			expect(fixture.appHost.querySelectorAll('[data-live-card]')).toHaveLength(
				6,
			)
			expect(fixture.appHost.querySelector('.laser-beam')).toBeNull()
			await fixture.stop(true)
		})
	})

	describe('canLoad', () => {
		it('redirects authenticated user to timetable', async () => {
			mockAuth.isAuthenticated = true
			const result = await sut.canLoad()
			expect(result).toBe('timetable')
		})

		it('allows unauthenticated user', async () => {
			const result = await sut.canLoad()
			expect(result).toBe(true)
		})

		it('returns a signed-in fan to passkey management after adding a passkey', async () => {
			// The hosted login lands on the app root after a passkey registration;
			// the marker passkey management left sends the fan back (design D4).
			mockAuth.isAuthenticated = true
			savePasskeyReturn('/settings/passkeys')
			expect(await sut.canLoad()).toBe('/settings/passkeys')
			// Single-shot: the next visit to the root goes to the timetable.
			expect(await sut.canLoad()).toBe('timetable')
		})

		it('drops the passkey marker for a guest', async () => {
			savePasskeyReturn('/settings/passkeys')
			expect(await sut.canLoad()).toBe(true)
			mockAuth.isAuthenticated = true
			expect(await sut.canLoad()).toBe('timetable')
		})

		it('allows an onboarding user to view Welcome (no forced resume)', async () => {
			mockOnboarding.isOnboarding = true

			// Welcome is reachable during onboarding so users can re-read the value
			// proposition; viewing it must not bounce them back into the flow.
			const result = await sut.canLoad()
			expect(result).toBe(true)
		})
	})

	describe('handleGetStarted', () => {
		it('navigates to discovery without clearing guest data or mutating onboarding', async () => {
			// @spec components/infrastructure/fan/web/route/welcome "Get Started initiates onboarding without clearing guest data"
			await sut.handleGetStarted()

			// Guest data (follows/home) MUST be preserved so that users who
			// tapped Get Started after already having followed artists as a
			// guest don't lose their work. Onboarding is a single flag that
			// already defaults to true, so there is no step cursor to set.
			expect(mockUserStore.clearGuest).not.toHaveBeenCalled()
			expect(mockFollowStore.clearGuest).not.toHaveBeenCalled()
			expect(mockRouter.load).toHaveBeenCalledWith('discovery')
		})

		it('reports that onboarding started', async () => {
			// @spec components/infrastructure/fan/web/route/welcome "Get Started"
			await sut.handleGetStarted()

			expect(mockAnalytics.capture).toHaveBeenCalledOnce()
			expect(mockAnalytics.capture).toHaveBeenCalledWith(
				Events.OnboardingStarted,
				{},
			)
		})
	})

	describe('handleLogin', () => {
		it('delegates to authService.signIn', async () => {
			await sut.handleLogin()
			expect(mockAuth.signIn).toHaveBeenCalledOnce()
		})

		// @spec components/infrastructure/fan/web/global/i18n "Login from the Welcome page in Japanese"
		it('asks the hosted login for the language the page shows', async () => {
			await mockI18n.setLocale('en')
			await mockI18n.setLocale('ja')

			await sut.handleLogin()

			expect(mockAuth.signIn).toHaveBeenCalledWith({
				uiLocales: 'ja',
				source: 'welcome',
			})
		})

		// @spec stories/sign-up-or-sign-in "Guest logs in from the landing page and keeps their follows"
		it('keeps guest follows, home and help-seen flags so the callback can merge them', async () => {
			await sut.handleLogin()

			expect(mockUserStore.clearGuest).not.toHaveBeenCalled()
			expect(mockFollowStore.clearGuest).not.toHaveBeenCalled()
			expect(mockAuth.signIn).toHaveBeenCalledOnce()
		})
	})

	describe('language picker', () => {
		it('currentLocale projects UserStore.currentLanguage (no local mirror)', () => {
			mockUserStore.currentLanguage = 'en'
			expect(sut.currentLocale).toBe('en')

			// A change to the store's projection is reflected without any local
			// @observable mirror to keep in sync.
			mockUserStore.currentLanguage = 'ja'
			expect(sut.currentLocale).toBe('ja')
		})

		it('selectLanguage routes the guest locale change through changeLocale → i18n + single language key', async () => {
			localStorage.removeItem('language')
			// Active locale starts at 'ja' (mock i18n default); pick 'en'.
			await sut.selectLanguage('en')

			expect(mockI18n.setLocale).toHaveBeenCalledWith('en')
			// The anonymous choice is persisted to the single `language` key (the
			// i18next detector cache) — no separate guest.language key.
			expect(localStorage.getItem('language')).toBe('en')
			localStorage.removeItem('language')
		})

		// @spec components/infrastructure/fan/web/global/i18n "Used by both Welcome and Settings"
		it('changes the language through the shared changeLocale utility, on its guest path', async () => {
			localStorage.removeItem('language')
			vi.mocked(changeLocale).mockClear()

			await sut.selectLanguage('en')

			// The same utility Settings calls (settings-language fixture); for a
			// guest it persists to the language key and makes no RPC.
			expect(changeLocale).toHaveBeenCalledExactlyOnceWith(
				expect.objectContaining({ auth: mockAuth }),
				'en',
			)
			expect(localStorage.getItem('language')).toBe('en')
			localStorage.removeItem('language')
		})

		it('selectLanguage is a no-op when the locale is unchanged', async () => {
			localStorage.removeItem('language')
			// Active locale is 'ja'; selecting 'ja' must not re-persist.
			await sut.selectLanguage('ja')

			expect(mockI18n.setLocale).not.toHaveBeenCalled()
			expect(localStorage.getItem('language')).toBeNull()
		})
	})

	/** A view observer the test drives, over the route's opening and Screen 1. */
	function watchScreens() {
		let report!: (entries: Partial<IntersectionObserverEntry>[]) => void
		const disconnect = vi.fn()
		vi.stubGlobal(
			'IntersectionObserver',
			class {
				constructor(callback: typeof report) {
					report = callback
				}
				observe(): void {}
				disconnect = disconnect
			},
		)
		const opening = document.createElement('welcome-opening')
		const hero = document.createElement('welcome-hero')
		const screen = document.createElement('div')
		screen.className = 'welcome-hero'
		hero.append(screen)
		sut.openingEl = opening
		sut.heroEl = hero
		sut.attached()
		return {
			disconnect,
			screen,
			/** The shares of the opening and of Screen 1 in the viewport. */
			see: (openingShare: number, heroShare: number) =>
				report([
					{ target: opening, intersectionRatio: openingShare },
					{ target: screen, intersectionRatio: heroShare },
				]),
		}
	}

	describe('the opening and Screen 1', () => {
		const sent = () =>
			mockAnalytics.capture.mock.calls.filter(([name]: [string]) =>
				name.startsWith('welcome.'),
			)

		afterEach(() => {
			sut.detaching()
			vi.unstubAllGlobals()
		})

		// @spec components/infrastructure/fan/web/route/welcome "Ambient background rests behind the opening"
		it('rests the ambient background while the opening fills the viewport', () => {
			visit()
			const { see } = watchScreens()
			expect(sut.openingCovers).toBe(true)
			see(0.5, 0.5)
			expect(sut.openingCovers).toBe(false)
			see(0, 1)
			expect(sut.openingCovers).toBe(false)
			see(1, 0)
			expect(sut.openingCovers).toBe(true)
		})

		/** Opens Welcome at this address; the device is assigned to Beam. */
		const visit = (address = '/welcome') => {
			localStorage.setItem(StorageKeys.welcomeOpeningFilm, 'beam')
			sut.loading({}, {
				queryParams: new URL(address, location.origin).searchParams,
			} as unknown as RouteNode)
		}

		// @spec components/infrastructure/fan/web/route/welcome "Reaching Screen 1"
		it('reports Screen 1 once per visit, with the film of the visit', () => {
			visit()
			const { see } = watchScreens()
			see(1, 0)
			expect(sent()).toEqual([])
			see(0, 1)
			see(1, 0)
			see(0, 1)
			expect(sent()).toEqual([[Events.WelcomeHeroViewed, { film: 'beam' }]])
		})

		// @spec components/infrastructure/fan/web/route/welcome "An assigned film"
		it('reports the assigned film as seen, with its variant of the Experiment', () => {
			visit()
			expect(sut.opening.film).toBe('beam')
			sut.onFilmSeen()
			expect(sent()).toEqual([
				[
					Events.WelcomeOpeningViewed,
					{ film: 'beam', '$feature/welcome-opening-film': 'beam' },
				],
			])
		})

		// @spec components/infrastructure/fan/web/route/welcome "A film named by the address"
		it('reports a film the address names as heard, but not as seen', () => {
			visit('/welcome?film=signal')
			expect(sut.opening.film).toBe('signal')
			sut.onFilmSeen()
			expect(sent()).toEqual([])
			sut.onFilmHeard()
			expect(sent()).toEqual([[Events.WelcomeSoundPlayed, { film: 'signal' }]])
		})

		it('scrolls to Screen 1 and leaves the motion to the stylesheet', () => {
			const { screen } = watchScreens()
			screen.scrollIntoView = vi.fn()
			sut.scrollToHero()
			expect(screen.scrollIntoView).toHaveBeenCalledWith({ block: 'start' })
		})
	})

	describe('detaching', () => {
		it('aborts the preview data controller', () => {
			const { disconnect } = watchScreens()
			const abortSpy = vi.spyOn(AbortController.prototype, 'abort')

			sut.detaching()

			expect(abortSpy).toHaveBeenCalled()
			expect(disconnect).toHaveBeenCalled()
			vi.unstubAllGlobals()
			abortSpy.mockRestore()
		})
	})

	describe('scrollToPreview', () => {
		let firstValueSection: HTMLElement
		let scrollIntoViewSpy: Mock<Element['scrollIntoView']>

		beforeEach(() => {
			firstValueSection = document.createElement('section')
			firstValueSection.className = 'welcome-demo'
			scrollIntoViewSpy = vi.fn<Element['scrollIntoView']>()
			firstValueSection.scrollIntoView = scrollIntoViewSpy
			host.appendChild(firstValueSection)
		})

		// No `behavior` is passed: smooth-vs-instant motion is governed by the
		// scroll container's CSS `scroll-behavior` (with a `prefers-reduced-motion`
		// override), so motion policy has a single source of truth in CSS.
		it('scrolls the first value section into view without a behavior override', () => {
			sut.scrollToPreview()

			expect(scrollIntoViewSpy).toHaveBeenCalledOnce()
			expect(scrollIntoViewSpy).toHaveBeenCalledWith({ block: 'start' })
		})

		it('is a no-op when the value sections are not rendered', () => {
			// Remove the section to simulate the empty-preview state
			// (dateGroups.length === 0 — the demo is excluded by if.bind).
			host.removeChild(firstValueSection)

			sut.scrollToPreview()

			expect(scrollIntoViewSpy).not.toHaveBeenCalled()
		})
	})

	describe('guided demo', () => {
		const reducedMotion = (reduced: boolean) => {
			mockAnimation.reducedMotion = reduced
		}

		beforeEach(() => {
			vi.useFakeTimers()
		})

		afterEach(() => {
			sut.detaching()
			vi.useRealTimers()
		})

		it('moves from the notification to the timetable after the exit, then shows the coach-mark', async () => {
			reducedMotion(false)
			sut.onNotificationTap()
			expect(sut.demoExiting).toBe(true)
			// A second tap while the notification leaves does nothing.
			sut.onNotificationTap()
			await vi.advanceTimersByTimeAsync(0)
			expect(sut.demoExiting).toBe(false)
			expect(sut.demoPhase).toBe('timetable')
			vi.advanceTimersByTime(5000)
			expect(sut.coachActive).toBe(true)
			sut.onCoachTap()
			expect(sut.coachActive).toBe(false)
			sut.coachActive = true
			sut.onCoachDismiss()
			expect(sut.coachActive).toBe(false)
		})

		it('goes straight to the timetable under reduced motion', () => {
			reducedMotion(true)
			sut.onNotificationTap()
			expect(sut.demoExiting).toBe(false)
			expect(sut.demoPhase).toBe('timetable')
		})

		it('cancels the coach-mark when a card is selected', () => {
			reducedMotion(true)
			sut.onNotificationTap()
			sut.onEventSelected(
				new CustomEvent('x', { detail: { event: {} } }) as never,
			)
			vi.advanceTimersByTime(5000)
			expect(sut.coachActive).toBe(false)
		})

		it('starts the demo when it scrolls into view, advancing by itself with motion', async () => {
			reducedMotion(false)
			let notify: (entries: { isIntersecting: boolean }[]) => void = () => {}
			const observe = vi.fn()
			const disconnect = vi.fn()
			vi.stubGlobal(
				'IntersectionObserver',
				class {
					constructor(cb: typeof notify) {
						notify = cb
					}
					observe = observe
					disconnect = disconnect
				},
			)
			sut.demoEl = document.createElement('div')
			sut.dateGroups = [{ home: [], nearby: [], away: [] } as never]
			await vi.advanceTimersByTimeAsync(0)
			expect(observe).toHaveBeenCalledWith(sut.demoEl)

			notify([{ isIntersecting: false }])
			expect(sut.demoEntered).toBe(false)
			notify([{ isIntersecting: true }])
			expect(sut.demoEntered).toBe(true)
			expect(disconnect).toHaveBeenCalled()
			vi.advanceTimersByTime(5000)
			expect(sut.demoExiting).toBe(true)
			vi.unstubAllGlobals()
		})

		it('shows the timetable at once when the demo scrolls into view under reduced motion', async () => {
			reducedMotion(true)
			let notify: (entries: { isIntersecting: boolean }[]) => void = () => {}
			vi.stubGlobal(
				'IntersectionObserver',
				class {
					constructor(cb: typeof notify) {
						notify = cb
					}
					observe = vi.fn()
					disconnect = vi.fn()
				},
			)
			sut.demoEl = document.createElement('div')
			sut.dateGroups = [{ home: [], nearby: [], away: [] } as never]
			await vi.advanceTimersByTimeAsync(0)
			notify([{ isIntersecting: true }])
			expect(sut.demoPhase).toBe('timetable')
			vi.unstubAllGlobals()
		})
	})
})

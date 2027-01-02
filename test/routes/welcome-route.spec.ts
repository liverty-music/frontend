import { I18N } from '@aurelia/i18n'
import { IRouter, type RouteNode } from '@aurelia/router'
import { tasksSettled } from '@aurelia/runtime'
import { createFixture } from '@aurelia/testing'
import { DI, IEventAggregator, INode, Registration } from 'aurelia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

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
				await import('../../src/adapter/rpc/clients')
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
		// @spec components/infrastructure/fan/web/route/welcome "Authenticated user visits landing page"
		it.each([true, false])(
			'redirects authenticated user to timetable (isOnboarding: %s)',
			async (isOnboarding) => {
				mockAuth.isAuthenticated = true
				mockOnboarding.isOnboarding = isOnboarding
				const result = await sut.canLoad()
				expect(result).toBe('timetable')
			},
		)

		it('decides only after the stored session was tried', async () => {
			let settle = (): void => {}
			mockAuth.ready = new Promise<void>((resolve) => {
				settle = resolve
			})
			const result = sut.canLoad()
			mockAuth.isAuthenticated = true
			settle()
			expect(await result).toBe('timetable')
		})

		// A visitor whose session cannot be restored is signed out here:
		// `auth-service.spec.ts` checks that, and `handleLogin` below the sign-in.
		// @spec components/infrastructure/fan/web/route/welcome "The stored session cannot be restored"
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
		// @spec components/infrastructure/fan/web/route/welcome "Log In initiates OAuth sign-in"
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

	/** A view observer the test drives, over the places of the screens. */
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
		const element = (name: string) => {
			const el = document.createElement(name)
			el.tabIndex = -1
			host.append(el)
			return el
		}
		sut.openingSpot = element('div')
		sut.heroSpot = element('div')
		sut.openingEl = element('welcome-opening')
		sut.heroEl = element('welcome-hero')
		sut.demoEl = element('section')
		sut.attached()
		return {
			disconnect,
			/** The shares of the opening and of Screen 1 in the viewport. */
			see: (openingShare: number, heroShare: number) =>
				report([
					{ target: sut.openingSpot, intersectionRatio: openingShare },
					{ target: sut.heroSpot, intersectionRatio: heroShare },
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

		// @spec components/infrastructure/fan/web/route/welcome "Out of sight"
		it('lets the opening rest once Screen 1 has taken its whole place', () => {
			visit()
			const { see } = watchScreens()
			see(0.01, 0.99)
			expect(sut.openingInView).toBe(true)
			see(0, 1)
			expect(sut.openingInView).toBe(false)
			see(0.01, 0.99)
			expect(sut.openingInView).toBe(true)
		})

		it('shows one screen at a time, and keeps it halfway to the next', () => {
			visit()
			const { see } = watchScreens()
			const shown = (opening: number, hero: number) => {
				see(opening, hero)
				return sut.screen
			}
			expect(shown(1, 0)).toBe('opening')
			expect(shown(0.5, 0.5)).toBe('opening')
			expect(shown(0.45, 0.55)).toBe('hero')
			expect(shown(0.5, 0.5)).toBe('hero')
			expect(shown(0, 0.5)).toBe('hero')
			expect(shown(0, 0.45)).toBe('demo')
			expect(shown(0, 1)).toBe('hero')
			expect(shown(0.55, 0.45)).toBe('opening')
		})

		// @spec components/infrastructure/fan/web/route/welcome "The keyboard goes along"
		it('takes the focus along to the next screen, but only from the one left', async () => {
			visit()
			const { see } = watchScreens()
			document.body.append(host)
			see(1, 0)
			sut.openingEl.focus()
			see(0, 1)
			await tasksSettled()
			expect(document.activeElement).toBe(sut.heroEl)

			sut.heroEl.blur()
			see(0, 0)
			await tasksSettled()
			expect(document.activeElement).toBe(document.body)
			host.remove()
		})
	})

	describe('the way from screen to screen', () => {
		let frames: ((now: number) => void)[]

		beforeEach(() => {
			frames = []
			vi.stubGlobal('requestAnimationFrame', (step: (now: number) => void) =>
				frames.push(step),
			)
		})

		afterEach(() => {
			sut.detaching()
			vi.unstubAllGlobals()
		})

		/** Places the target one screen further down the page. */
		const below = (target: HTMLElement) => {
			target.getBoundingClientRect = () =>
				({ top: 800 - host.scrollTop }) as DOMRect
		}

		// @spec components/infrastructure/fan/web/route/welcome "The scroll control leads to Screen 1"
		it('glides to Screen 1, and to the demo', () => {
			watchScreens()
			for (const [target, go] of [
				[sut.heroSpot, () => sut.scrollToHero()],
				[sut.demoEl!, () => sut.scrollToPreview()],
			] as const) {
				host.scrollTop = 0
				below(target)
				go()
				expect(host.scrollTop).toBe(0)
				frames.at(-1)!(performance.now() + 5000)
				expect(host.scrollTop).toBe(800)
			}
		})

		// @spec components/infrastructure/fan/web/route/welcome "Reduced motion jumps"
		it('jumps under reduced motion', () => {
			mockAnimation.reducedMotion = true
			watchScreens()
			below(sut.heroSpot)
			sut.scrollToHero()
			expect(host.scrollTop).toBe(800)
			expect(frames).toEqual([])
		})

		it('goes nowhere when there is no preview', () => {
			watchScreens()
			sut.demoEl = undefined
			sut.scrollToPreview()
			expect(frames).toEqual([])
			expect(host.scrollTop).toBe(0)
		})

		// @spec components/infrastructure/fan/web/route/welcome "A tap while the page still scrolls"
		it('comes to rest on the opening while the page is held, and moves again after', () => {
			watchScreens()
			host.scrollTop = 40
			sut.held = true
			expect(host.scrollTop).toBe(0)
			host.scrollTop = 120
			host.dispatchEvent(new Event('scroll'))
			expect(host.scrollTop).toBe(0)

			sut.held = false
			host.scrollTop = 120
			host.dispatchEvent(new Event('scroll'))
			expect(host.scrollTop).toBe(120)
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

	describe('guided demo', () => {
		const reducedMotion = (reduced: boolean) => {
			mockAnimation.reducedMotion = reduced
		}

		beforeEach(() => {
			vi.useFakeTimers()
			sut.opening = { film: 'beam', assigned: true }
		})

		afterEach(() => {
			sut.detaching()
			vi.useRealTimers()
		})

		// @spec components/infrastructure/fan/web/route/welcome "Notification advances to the timetable"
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

		// @spec components/infrastructure/fan/web/route/welcome "Notification transitions into the timetable"
		it('shows the timetable only once the notification has left', async () => {
			let left!: () => void
			const finished = new Promise<void>((resolve) => {
				left = resolve
			})
			const notification = document.createElement('div')
			notification.className = 'welcome-demo-notification'
			notification.getAnimations = () => [{ finished } as unknown as Animation]
			host.append(notification)

			sut.onNotificationTap()
			await vi.advanceTimersByTimeAsync(1000)
			expect(sut.demoExiting).toBe(true)
			expect(sut.demoPhase).toBe('notification')

			left()
			await vi.advanceTimersByTimeAsync(0)
			expect(sut.demoExiting).toBe(false)
			expect(sut.demoPhase).toBe('timetable')
		})

		// @spec components/infrastructure/fan/web/route/welcome "Notification transitions into the timetable"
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

		// @spec components/infrastructure/fan/web/route/welcome "Demo begins on scroll entry"
		// @spec components/infrastructure/fan/web/route/welcome "Notification advances to the timetable"
		it('starts the demo when it comes into view, advancing by itself with motion', async () => {
			const { see } = watchScreens()
			see(0, 1)
			vi.advanceTimersByTime(10_000)
			expect(sut.demoExiting).toBe(false)
			see(0, 0)
			vi.advanceTimersByTime(4999)
			expect(sut.demoExiting).toBe(false)
			vi.advanceTimersByTime(1)
			expect(sut.demoExiting).toBe(true)
			await vi.advanceTimersByTimeAsync(0)
			expect(sut.demoPhase).toBe('timetable')
			vi.unstubAllGlobals()
		})

		it('starts the demo once, however often it comes into view', () => {
			const { see } = watchScreens()
			see(0, 0)
			vi.advanceTimersByTime(3000)
			see(0, 1)
			see(0, 0)
			vi.advanceTimersByTime(2000)
			expect(sut.demoExiting).toBe(true)
			vi.unstubAllGlobals()
		})

		it('shows the timetable at once when the demo comes into view under reduced motion', () => {
			reducedMotion(true)
			const { see } = watchScreens()
			see(0, 0)
			expect(sut.demoPhase).toBe('timetable')
			vi.unstubAllGlobals()
		})
	})
})

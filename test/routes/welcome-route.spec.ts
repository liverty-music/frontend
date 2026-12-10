import { I18N } from '@aurelia/i18n'
import { IRouter } from '@aurelia/router'
import { DI, IEventAggregator, INode, Registration } from 'aurelia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { savePasskeyReturn } from '../../src/adapter/storage/passkey-return-storage'
import {
	Events,
	IAnalyticsService,
} from '../../src/lib/analytics/analytics-service'
import type { IBrowserHandoffService as BrowserHandoff } from '../../src/services/browser-handoff-service'
import { createTestContainer } from '../helpers/create-container'
import { USER_AGENTS } from '../helpers/user-agents'
import { createMockAnalytics } from '../helpers/mock-analytics'
import type { createMockI18n } from '../helpers/mock-i18n'
import { createMockRouter } from '../helpers/mock-router'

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

vi.mock('../../src/constants/preview-artists', () => ({
	getPreviewArtistIds: () => ['a1', 'a2'],
	getPreviewArtistNameMap: () =>
		new Map([
			['a1', 'Artist A'],
			['a2', 'Artist B'],
		]),
	PREVIEW_MIN_ARTISTS_WITH_CONCERTS: 1,
	__resetPreviewArtistsForTests: () => {},
}))

// The shared language-change utility, spied but kept real, so a test can tell
// the route delegates to it.
vi.mock('../../src/util/change-locale', async (importOriginal) => {
	const actual =
		await importOriginal<typeof import('../../src/util/change-locale')>()
	return { ...actual, changeLocale: vi.fn(actual.changeLocale) }
})
const { changeLocale } = await import('../../src/util/change-locale')

const { WelcomeRoute } = await import('../../src/routes/welcome/welcome-route')
const { IBrowserHandoffService } = await import(
	'../../src/services/browser-handoff-service'
)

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
	let handoff: BrowserHandoff

	beforeEach(() => {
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
			Registration.instance(IAnalyticsService, mockAnalytics),
		)
		container.register(WelcomeRoute)
		sut = container.get(WelcomeRoute)
		handoff = container.get(IBrowserHandoffService)
		// createTestContainer pre-registers its own I18N mock and the first
		// instance registration for a key wins in Aurelia DI, so read back the
		// instance the route actually resolved rather than registering a second.
		mockI18n = container.get(I18N) as ReturnType<typeof createMockI18n>
	})

	afterEach(() => {
		vi.restoreAllMocks()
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

	describe('handleGetStarted in an in-app browser', () => {
		const SPEC = 'components/infrastructure/fan/web'
		beforeEach(() => {
			vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(
				USER_AGENTS.iphoneX,
			)
		})

		it(`@spec ${SPEC}/global/browser-handoff "Get Started inside an in-app browser"`, async () => {
			void sut.handleGetStarted()
			await Promise.resolve()

			expect(handoff.request?.step).toBe('offer')
			expect(mockRouter.load).not.toHaveBeenCalled()
		})

		it(`@spec ${SPEC}/route/welcome "Get Started initiates onboarding without clearing guest data"`, async () => {
			const tapped = sut.handleGetStarted()
			await Promise.resolve()

			handoff.continueHere()
			await tapped

			expect(mockRouter.load).toHaveBeenCalledWith('discovery')
			expect(mockUserStore.clearGuest).not.toHaveBeenCalled()
			expect(mockFollowStore.clearGuest).not.toHaveBeenCalled()
		})

		it(`@spec ${SPEC}/route/welcome "Get Started in an in-app browser"`, async () => {
			const tapped = sut.handleGetStarted()
			await Promise.resolve()
			// Sent at the tap, before the guest answers the dialog.
			expect(mockAnalytics.capture).toHaveBeenCalledWith(
				Events.OnboardingStarted,
				{},
			)

			handoff.continueHere()
			await tapped

			const started = mockAnalytics.capture.mock.calls.filter(
				([name]) => name === Events.OnboardingStarted,
			)
			expect(started).toHaveLength(1)
		})
	})

	describe('handleGetStarted', () => {
		it('navigates to discovery without clearing guest data or mutating onboarding', async () => {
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

	describe('detaching', () => {
		it('aborts the preview data controller', () => {
			const abortSpy = vi.spyOn(AbortController.prototype, 'abort')

			// Trigger attached to create abort controller
			sut.attached()
			sut.detaching()

			expect(abortSpy).toHaveBeenCalled()
			abortSpy.mockRestore()
		})
	})

	describe('scrollToPreview', () => {
		let firstValueSection: HTMLElement
		let scrollIntoViewSpy: ReturnType<typeof vi.fn>

		beforeEach(() => {
			firstValueSection = document.createElement('section')
			firstValueSection.className = 'welcome-demo'
			scrollIntoViewSpy = vi.fn()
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
		const reducedMotion = (reduced: boolean) =>
			vi.spyOn(window, 'matchMedia').mockImplementation(
				(query: string) =>
					({
						matches: reduced,
						media: query,
						addEventListener: () => {},
						removeEventListener: () => {},
					}) as unknown as MediaQueryList,
			)

		beforeEach(() => {
			vi.useFakeTimers()
		})

		afterEach(() => {
			sut.detaching()
			vi.useRealTimers()
		})

		it('moves from the notification to the timetable after the exit, then shows the coach-mark', () => {
			reducedMotion(false)
			sut.onNotificationTap()
			expect(sut.demoExiting).toBe(true)
			// A second tap while the notification leaves does nothing.
			sut.onNotificationTap()
			vi.advanceTimersByTime(760)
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

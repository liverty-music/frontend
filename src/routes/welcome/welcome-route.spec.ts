import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Concert } from '../../entities/concert'

// ── Dependency mocks ──────────────────────────────────────────────────────────

const mockLogger = {
	scopeTo: () => ({
		debug: vi.fn(),
		info: vi.fn(),
		warn: vi.fn(),
		error: vi.fn(),
	}),
}

const mockFollowStore = { clearGuest: vi.fn(), guestFollows: [] as unknown[] }
// Reduced motion off by default; individual tests override.
const mockAnimation = { reducedMotion: false }
const mockOnboarding = { isCompleted: false, finish: vi.fn() }
const mockAuthService = { isAuthenticated: false, ready: Promise.resolve() }

vi.mock('aurelia', async (importOriginal) => {
	const actual = await importOriginal<typeof import('aurelia')>()
	return {
		...actual,
		// runTasks is called inside the View Transition path; make it a no-op spy.
		runTasks: vi.fn(),
		resolve: vi.fn((token: unknown) => {
			const map: Record<string, unknown> = {
				ILogger: mockLogger,
				IAuthService: mockAuthService,
				IUserStore: { currentLanguage: 'ja', clearGuest: vi.fn() },
				IFollowStore: mockFollowStore,
				IOnboardingService: mockOnboarding,
				IRouter: { load: vi.fn() },
				IEventAggregator: { publish: vi.fn() },
				I18N: { getLocale: () => 'ja', tr: (k: string) => k },
				IConcertStore: { listByArtists: vi.fn(), toDateGroups: vi.fn() },
				INode: document.createElement('div'),
				IAnimationPreference: mockAnimation,
			}
			const tokenAny = token as { friendlyName?: string }
			return map[tokenAny.friendlyName ?? ''] ?? {}
		}),
		bindable: actual.bindable,
	}
})

import { resolve, runTasks } from 'aurelia'
import type { ConcertSelectedDetail } from '../../components/timetable-grid/concert-card'
import { WelcomeRoute } from './welcome-route'

/** The box of the card the visitor taps. */
const card = document.createElement('div')

function makeEvent(id: string): Concert {
	return { id, artistName: 'A', artistId: id } as Concert
}

describe('WelcomeRoute — guided demo state machine', () => {
	let sut: WelcomeRoute

	beforeEach(() => {
		vi.clearAllMocks()
		mockAnimation.reducedMotion = false
		vi.mocked(runTasks).mockReset()
		// No View Transitions in jsdom → the instant-swap path is exercised.
		;(
			document as unknown as { startViewTransition?: unknown }
		).startViewTransition = undefined
		sut = new WelcomeRoute()
	})

	it('starts on the notification phase', () => {
		expect(sut.demoPhase).toBe('notification')
		expect(sut.coachActive).toBe(false)
	})

	/**
	 * Puts the notification the demo animates into the route's host, with an
	 * exit animation the test ends by hand.
	 */
	function mountNotification(): () => Promise<void> {
		const el = document.createElement('div')
		el.className = 'welcome-demo-notification'
		let finish!: () => void
		const finished = new Promise<void>((resolve) => {
			finish = resolve
		})
		el.getAnimations = () => [{ finished }] as unknown as Animation[]
		;(sut as unknown as { host: HTMLElement }).host.replaceChildren(el)
		return async () => {
			finish()
			for (let i = 0; i < 5; i++) await Promise.resolve()
		}
	}

	it('plays the exit first, then swaps in the timetable when the exit ends (sequential)', async () => {
		const endExit = mountNotification()
		sut.onNotificationTap()
		// The notification is dismissing — still on the notification phase, and
		// nothing but the animation's end moves it on.
		expect(sut.demoExiting).toBe(true)
		for (let i = 0; i < 5; i++) await Promise.resolve()
		expect(sut.demoPhase).toBe('notification')
		await endExit()
		expect(sut.demoExiting).toBe(false)
		expect(sut.demoPhase).toBe('timetable')
	})

	it('leaves the demo where it is when the screen goes during the exit', async () => {
		const endExit = mountNotification()
		sut.onNotificationTap()
		sut.detaching()
		await endExit()
		expect(sut.demoPhase).toBe('notification')
	})

	// @spec components/infrastructure/fan/web/route/welcome "The demo's guide appears after 5 seconds"
	it('activates the coach-mark a delay after the timetable appears', async () => {
		vi.useFakeTimers()
		try {
			const endExit = mountNotification()
			sut.onNotificationTap()
			await endExit() // exit → timetable
			// Not shown immediately — a self-directed visitor gets time to tap first.
			expect(sut.coachActive).toBe(false)
			await vi.advanceTimersByTimeAsync(4999)
			expect(sut.coachActive).toBe(false)
			await vi.advanceTimersByTimeAsync(1) // 5 s of interactive timetable
			expect(sut.coachActive).toBe(true)
		} finally {
			vi.useRealTimers()
		}
	})

	// @spec components/infrastructure/fan/web/route/welcome "A card tap before 5 seconds cancels the guide"
	it('a card tap before the coach delay cancels the coach-mark', async () => {
		vi.useFakeTimers()
		try {
			sut.detailSheet = { open: vi.fn() } as any
			const endExit = mountNotification()
			sut.onNotificationTap()
			await endExit() // exit → timetable, coach timer running
			const event = new CustomEvent('event-selected', {
				detail: { event: makeEvent('c1'), card },
			})
			sut.onEventSelected(event as CustomEvent<ConcertSelectedDetail>)
			await vi.advanceTimersByTimeAsync(5000)
			expect(sut.coachActive).toBe(false)
		} finally {
			vi.useRealTimers()
		}
	})

	// @spec components/infrastructure/fan/web/route/welcome "A card opens the concert sheet"
	it('opens the detail sheet and dismisses the coach on card selection', () => {
		const open = vi.fn()
		sut.detailSheet = { open } as any
		sut.coachActive = true
		const event = new CustomEvent('event-selected', {
			detail: { event: makeEvent('c1'), card },
		})
		sut.onEventSelected(event as CustomEvent<ConcertSelectedDetail>)
		expect(open).toHaveBeenCalledWith(
			expect.objectContaining({ id: 'c1' }),
			'page',
			false,
			card,
		)
		expect(sut.coachActive).toBe(false)
	})

	it('coach tap and dismiss both clear coachActive', () => {
		sut.coachActive = true
		sut.onCoachTap()
		expect(sut.coachActive).toBe(false)
		sut.coachActive = true
		sut.onCoachDismiss()
		expect(sut.coachActive).toBe(false)
	})

	// @spec components/infrastructure/fan/web/route/welcome "The demo's guide closes on a tap or on leaving"
	describe('coach mark goes from active to inactive, leaving onboarding alone', () => {
		const resolved = () =>
			vi
				.mocked(resolve)
				.mock.calls.map(
					([token]) => (token as { friendlyName?: string }).friendlyName,
				)

		async function activeCoach(): Promise<void> {
			sut.onNotificationTap()
			await vi.advanceTimersByTimeAsync(760 + 5000)
			expect(sut.coachActive).toBe(true)
		}

		beforeEach(() => {
			vi.useFakeTimers()
			localStorage.setItem('onboardingComplete', 'false')
		})

		afterEach(() => {
			vi.useRealTimers()
			localStorage.removeItem('onboardingComplete')
		})

		it.each([
			['the highlighted card is tapped', () => sut.onCoachTap()],
			['the visitor taps outside it', () => sut.onCoachDismiss()],
			['the visitor leaves Welcome', () => sut.detaching()],
		])('when %s', async (_, act) => {
			await activeCoach()
			act()
			expect(sut.coachActive).toBe(false)
			// It never comes back on this visit.
			await vi.advanceTimersByTimeAsync(10_000)
			expect(sut.coachActive).toBe(false)
			// Welcome only reads onboarding state (canLoad); it never latches it, and
			// the stored flag is untouched.
			expect(resolved()).toContain('IUserStore')
			expect(mockOnboarding.finish).not.toHaveBeenCalled()
			expect(localStorage.getItem('onboardingComplete')).toBe('false')
		})
	})
})

describe('WelcomeRoute — no-preview fallback + detach', () => {
	let sut: WelcomeRoute

	beforeEach(() => {
		vi.clearAllMocks()
		mockAnimation.reducedMotion = false
		sut = new WelcomeRoute()
	})

	it('dateGroups starts empty so the demo is not rendered', () => {
		expect(sut.dateGroups).toHaveLength(0)
	})

	it('aborts the in-flight load on detach', () => {
		const ac = new AbortController()
		;(sut as any).abortController = ac
		const spy = vi.spyOn(ac, 'abort')
		sut.detaching()
		expect(spy).toHaveBeenCalled()
	})
})

describe('WelcomeRoute — canLoad for a guest', () => {
	let sut: WelcomeRoute

	beforeEach(() => {
		vi.clearAllMocks()
		mockAuthService.isAuthenticated = false
		mockFollowStore.guestFollows = []
		mockOnboarding.isCompleted = false
		sut = new WelcomeRoute()
	})

	// @spec components/infrastructure/fan/web/route/welcome "Returning guest opens Welcome"
	it('shows Welcome to a returning guest (onboarding complete, follows an artist)', async () => {
		mockOnboarding.isCompleted = true
		mockFollowStore.guestFollows = [{}, {}]

		expect(await sut.canLoad()).toBe(true)
		expect(mockFollowStore.clearGuest).not.toHaveBeenCalled()
	})

	// @spec components/infrastructure/fan/web/route/welcome "Guest in onboarding opens Welcome"
	// @spec components/infrastructure/fan/web/route/welcome "The page's address"
	it('lets a guest still in onboarding load Welcome, with or without follows', async () => {
		mockFollowStore.guestFollows = []
		expect(await sut.canLoad()).toBe(true)

		mockFollowStore.guestFollows = [{}]
		expect(await sut.canLoad()).toBe(true)
	})

	// @spec components/infrastructure/fan/web/route/welcome "Guest with no follows opens Welcome"
	it('lets a completed guest with no follows load Welcome', async () => {
		mockOnboarding.isCompleted = true
		mockFollowStore.guestFollows = []

		expect(await sut.canLoad()).toBe(true)
	})
})

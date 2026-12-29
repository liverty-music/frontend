import { I18N, I18nConfiguration } from '@aurelia/i18n'
import type { RouteNode } from '@aurelia/router'
import { tasksSettled } from '@aurelia/runtime'
import { createFixture } from '@aurelia/testing'
import {
	CustomElement,
	type IContainer,
	IEventAggregator,
	Registration,
} from 'aurelia'
import { ErrorResponse } from 'oidc-client-ts'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
	saveAuthAttempt,
	takeAuthAttempt,
} from '../../src/adapter/storage/auth-attempt-storage'
import { ILocalStorage } from '../../src/adapter/storage/local-storage'
import { IAppConfig } from '../../src/config/app-config'
import { StorageKeys } from '../../src/constants/storage-keys'
import { IAnalyticsService } from '../../src/lib/analytics/analytics-service'
import en from '../../src/locales/en/translation.json'
import ja from '../../src/locales/ja/translation.json'
import { SignInCallbackRoute } from '../../src/routes/sign-in-callback/sign-in-callback-route'
import { IAuthService } from '../../src/services/auth-service'
import { GuestMigrationRequested } from '../../src/services/events/guest-migration-requested'
import { IOnboardingService } from '../../src/services/onboarding-service'
import { ITicketJourneyStore } from '../../src/services/ticket-journey-store'
import { IUserStore } from '../../src/services/user-store'
import { createTestContainer } from '../helpers/create-container'
import { createMockAnalytics } from '../helpers/mock-analytics'
import { createMockAppConfig } from '../helpers/mock-app-config'
import { createMockAuth } from '../helpers/mock-auth'
import type { createMockI18n } from '../helpers/mock-i18n'

/**
 * Build the handleCallback result: the OIDC User. `flow` mirrors the OIDC
 * application `state` that `signUp()` round-trips ({ flow: 'signup' }); omit it
 * to simulate a sign-in or an older in-flight redirect that carries no marker.
 * The callback gates the post-signup dialog on this marker AND `created`.
 */
function authUser(
	email: string | undefined,
	flow?: 'signup',
): { profile: { email?: string }; state?: { flow: 'signup' } } {
	return {
		profile: email ? { email } : {},
		...(flow ? { state: { flow } } : {}),
	}
}

function createMockOnboarding() {
	return {
		finish: vi.fn(),
	}
}

// UserStore owns the User entity and the guest slice on this path: the account
// load (`ensureLoaded`, `current`) and the guest reset (`clearGuest`).
// `ensureLoaded` resolves a ProvisionResult { user, created }; per-test
// overrides set `created` to drive the post-signup-dialog assertions. What the
// store does with a guest home is in test/services/guest-data.spec.ts.
function createMockUserStore() {
	const stub = { id: 'u1', email: 'u@test.com', name: 'U' }
	return {
		current: stub as unknown as
			import('../../src/entities/user').User | undefined,
		clearGuest: vi.fn(),
		ensureLoaded: vi.fn().mockResolvedValue({ user: stub, created: false }),
	}
}

describe('SignInCallbackRoute', () => {
	let sut: SignInCallbackRoute
	let mockAuth: ReturnType<typeof createMockAuth>
	// UserStore is the single owner of both the User entity bootstrap and the
	// guest slice on this path. `mockUserService` is kept as an alias to the
	// same merged store object so the existing entity-bootstrap assertions read
	// naturally (ensureLoaded / current) while still resolving the one
	// IUserStore the route now injects.
	let mockUserStore: ReturnType<typeof createMockUserStore>
	let mockUserService: ReturnType<typeof createMockUserStore>
	let mockOnboarding: ReturnType<typeof createMockOnboarding>
	let mockI18n: ReturnType<typeof createMockI18n>
	let mockEa: {
		publish: ReturnType<typeof vi.fn>
		subscribe: ReturnType<typeof vi.fn>
	}
	/** The ILocalStorage the route writes to; fresh for every setup(). */
	let storage: ILocalStorage

	function createMemoryStorage(): ILocalStorage {
		const map = new Map<string, string>()
		return {
			getItem: (k) => map.get(k) ?? null,
			setItem: (k, v) => {
				map.set(k, v)
			},
			removeItem: (k) => {
				map.delete(k)
			},
			removeByPrefix: (prefix) => {
				for (const k of [...map.keys()]) if (k.startsWith(prefix)) map.delete(k)
			},
		}
	}

	let container: IContainer
	let journeyStore: {
		load: ReturnType<typeof vi.fn>
		statusFor: ReturnType<typeof vi.fn>
		setStatus: ReturnType<typeof vi.fn>
	}

	function setup() {
		mockUserStore = createMockUserStore()
		mockUserService = mockUserStore
		storage = createMemoryStorage()
		journeyStore = {
			load: vi.fn(async () => new Map()),
			statusFor: vi.fn(() => undefined),
			setStatus: vi.fn(async () => {}),
		}
		container = createTestContainer(
			Registration.instance(ITicketJourneyStore, journeyStore),
			Registration.instance(ILocalStorage, storage),
			Registration.instance(IAuthService, mockAuth as IAuthService),
			Registration.instance(
				IOnboardingService,
				mockOnboarding as unknown as IOnboardingService,
			),
			Registration.instance(IUserStore, mockUserStore as unknown as IUserStore),
			Registration.instance(
				IEventAggregator,
				mockEa as unknown as IEventAggregator,
			),
		)
		container.register(SignInCallbackRoute)
		sut = container.get(SignInCallbackRoute)
		// createTestContainer pre-registers the mock I18N; resolve the
		// same instance the route will use so test-side spies on setLocale
		// observe what production code sees.
		mockI18n = container.get(I18N) as ReturnType<typeof createMockI18n>
	}

	beforeEach(() => {
		mockAuth = createMockAuth({
			isAuthenticated: false,
			ready: Promise.resolve(),
		})
		mockOnboarding = createMockOnboarding()
		mockEa = { publish: vi.fn(), subscribe: vi.fn() }
		setup()
	})

	describe('failure report', () => {
		beforeEach(() => sessionStorage.clear())

		it(`@spec components/infrastructure/fan/web/global/analytics "Failed sign-in"`, async () => {
			saveAuthAttempt({ kind: 'sign_in', source: 'welcome' })
			mockAuth.handleCallback = vi
				.fn()
				.mockRejectedValue(new Error('No matching state found in storage'))

			await sut.canLoad({}, {} as RouteNode)

			expect(sut.failed).toBe(true)
			const analytics = container.get(IAnalyticsService)
			expect(analytics.capture).toHaveBeenCalledExactlyOnceWith('auth.failed', {
				flow: 'sign_in',
				source: 'welcome',
				failure_kind: 'state_missing',
			})
		})

		it.each([
			[new ErrorResponse({ error: 'access_denied' }), 'rejected'],
			[new TypeError('Failed to fetch'), 'network'],
			[new Error('signinCallback returned no user'), 'other'],
		])('names the kind of %s as %s', async (error, failure_kind) => {
			mockAuth.handleCallback = vi.fn().mockRejectedValue(error)

			await sut.canLoad({}, {} as RouteNode)

			// Nothing kept of a start in this tab: said so, not guessed.
			expect(container.get(IAnalyticsService).capture).toHaveBeenCalledWith(
				'auth.failed',
				{ flow: 'unknown', source: 'unknown', failure_kind },
			)
		})

		it(`@spec components/infrastructure/fan/web/global/analytics "Successful sign-up"`, async () => {
			saveAuthAttempt({ kind: 'sign_up', source: 'welcome' })
			mockAuth.handleCallback = vi
				.fn()
				.mockResolvedValue(authUser('new@example.com', 'signup'))

			await sut.canLoad({}, {} as RouteNode)

			expect(container.get(IAnalyticsService).capture).not.toHaveBeenCalledWith(
				'auth.failed',
				expect.anything(),
			)
			// A later callback cannot claim this start.
			expect(takeAuthAttempt()).toBeNull()
		})
	})

	describe('canLoad', () => {
		// @spec stories/complete-onboarding "Completion latches on sign-in or sign-up"
		it('redirects to timetable for returning user (ensureLoaded resolves the existing User, Create not called)', async () => {
			mockAuth.handleCallback = vi
				.fn()
				.mockResolvedValue(authUser('existing@example.com'))

			const result = await sut.canLoad({}, {} as RouteNode)

			// Assert the language argument so a regression that drops it
			// (reverting to the old zero-arg form) fails here instead of
			// silently breaking the backend Create RPC's protovalidate
			// constraint on empty preferred_language.
			expect(mockUserService.ensureLoaded).toHaveBeenCalledWith(
				expect.stringMatching(/^(en|ja)$/),
			)
			expect(mockOnboarding.finish).toHaveBeenCalled()
			expect(mockUserStore.clearGuest).toHaveBeenCalled()
			expect(result).toBe('/timetable')
		})

		// @spec stories/merge-guest-data-on-signup "Identity already has an account"
		// @spec stories/merge-guest-data-on-signup "Follow call fails during merge"
		// @spec stories/sign-up-or-sign-in "Registration Callback for an already registered identity"
		// The merge is a published event, so onboarding completes whatever its outcome.
		it('keeps the existing account and still requests the guest merge', async () => {
			mockAuth.handleCallback = vi
				.fn()
				.mockResolvedValue(authUser('existing@example.com'))

			storage.removeItem('postSignup.shown')
			const result = await sut.canLoad({}, {} as RouteNode)

			// Treated as a returning fan: no post-signup dialog, the guest slice is
			// cleared, and the follow migration continues.
			expect(storage.getItem('postSignup.shown')).toBeNull()
			expect(mockEa.publish).toHaveBeenCalledWith(
				expect.any(GuestMigrationRequested),
			)
			expect(mockUserService.clearGuest).toHaveBeenCalled()
			expect(mockOnboarding.finish).toHaveBeenCalled()
			expect(result).toBe('/timetable')
		})

		it('completes the callback when no account can be resolved', async () => {
			mockAuth.handleCallback = vi.fn().mockResolvedValue(authUser(undefined))
			mockUserService.current = undefined
			mockUserService.ensureLoaded = vi
				.fn()
				.mockResolvedValue({ user: undefined, created: false })

			const result = await sut.canLoad({}, {} as RouteNode)

			expect(mockEa.publish).not.toHaveBeenCalledWith(
				expect.any(GuestMigrationRequested),
			)
			expect(mockOnboarding.finish).toHaveBeenCalled()
			expect(mockUserStore.clearGuest).toHaveBeenCalled()
			expect(result).toBe('/timetable')
		})

		it('sets postSignupShown for a new account from the sign-up flow', async () => {
			// @spec components/infrastructure/fan/web/global/post-signup-dialog "Sign-up from the landing page"
			// @spec stories/complete-onboarding "Completion latches on sign-in or sign-up"
			mockAuth.handleCallback = vi
				.fn()
				.mockResolvedValue(authUser('new@example.com', 'signup'))
			mockUserService.ensureLoaded = vi
				.fn()
				.mockResolvedValue({ user: mockUserService.current, created: true })

			storage.removeItem('postSignup.shown')
			const result = await sut.canLoad({}, {} as RouteNode)

			// The visitor's language goes with the account load: a new account is
			// created with it (the app is in Japanese, the mock i18n's locale).
			expect(mockUserService.ensureLoaded).toHaveBeenCalledWith('ja')
			expect(mockOnboarding.finish).toHaveBeenCalled()
			expect(result).toBe('/timetable')
			expect(storage.getItem('postSignup.shown')).toBe('pending')
		})

		describe('sign-up started by the ticket sale notification button', () => {
			function notifyUser(eventId: string) {
				return {
					profile: { email: 'new@example.com' },
					state: {
						flow: 'signup',
						returnTo: `/timetable?concert=${eventId}`,
						trackEventId: eventId,
					},
				}
			}

			it('tracks the event as the fan own choice and returns to its detail sheet', async () => {
				const order: string[] = []
				journeyStore.setStatus.mockImplementation(async () => {
					order.push('setStatus')
				})
				mockEa.publish.mockImplementation(() => order.push('merge'))
				mockAuth.handleCallback = vi.fn().mockResolvedValue(notifyUser('ev-9'))

				const result = await sut.canLoad({}, {} as RouteNode)

				expect(journeyStore.setStatus).toHaveBeenCalledWith('ev-9', 'tracking')
				// After the account is resolved and the guest merge was requested.
				expect(mockUserService.ensureLoaded).toHaveBeenCalled()
				expect(order).toEqual(['merge', 'setStatus'])
				expect(result).toBe('/timetable?concert=ev-9')
			})

			it('keeps a journey an existing account already holds for the event', async () => {
				journeyStore.statusFor.mockReturnValue('paid')
				mockAuth.handleCallback = vi.fn().mockResolvedValue(notifyUser('ev-9'))

				const result = await sut.canLoad({}, {} as RouteNode)

				expect(journeyStore.load).toHaveBeenCalled()
				expect(journeyStore.setStatus).not.toHaveBeenCalled()
				expect(result).toBe('/timetable?concert=ev-9')
			})

			it('still returns to the sheet when the save fails', async () => {
				journeyStore.setStatus.mockRejectedValue(new Error('rpc'))
				mockAuth.handleCallback = vi.fn().mockResolvedValue(notifyUser('ev-9'))

				const result = await sut.canLoad({}, {} as RouteNode)

				expect(result).toBe('/timetable?concert=ev-9')
				expect(sut.failed).toBe(false)
			})

			// @spec components/infrastructure/fan/web/global/post-signup-dialog "Dialog shown after first signup"
			// @spec components/infrastructure/fan/web/global/celebration-overlay "Sign-up from the notification button"
			it('schedules the dialog after the sheet, with no celebration', async () => {
				storage.removeItem('postSignup.shown')
				mockUserService.ensureLoaded = vi
					.fn()
					.mockResolvedValue({ user: mockUserService.current, created: true })
				mockAuth.handleCallback = vi.fn().mockResolvedValue(notifyUser('ev-9'))

				await sut.canLoad({}, {} as RouteNode)

				expect(storage.getItem('postSignup.shown')).toBe('pending-track')
			})

			it('tracks nothing on a sign-up that did not ask for it', async () => {
				mockAuth.handleCallback = vi.fn().mockResolvedValue({
					profile: { email: 'new@example.com' },
					state: { flow: 'signup' },
				})

				await sut.canLoad({}, {} as RouteNode)

				expect(journeyStore.setStatus).not.toHaveBeenCalled()
			})
		})

		describe('sign-up started on a concert page', () => {
			function concertPageUser(returnTo: string) {
				return {
					profile: { email: 'new@example.com' },
					state: { flow: 'signup', origin: 'concert-page', returnTo },
				}
			}

			it('returns to the concert page with onboarding complete and follows migrated, without arming the post-signup surfaces', async () => {
				// @spec components/infrastructure/fan/web/route/concert "Guest signs up to buy"
				// @spec stories/sign-up-or-sign-in "Sign-up from the concert page without a home"
				// @spec components/infrastructure/fan/web/global/post-signup-dialog "Guest signs up while buying"
				mockAuth.handleCallback = vi
					.fn()
					.mockResolvedValue(concertPageUser('/concerts/ev-1'))
				mockUserService.ensureLoaded = vi
					.fn()
					.mockResolvedValue({ user: mockUserService.current, created: true })

				storage.removeItem('postSignup.shown')
				const result = await sut.canLoad({}, {} as RouteNode)

				// The guest chose no home: the account is created without one
				// (by ensureLoaded) and the callback goes straight back to the
				// concert page; the Timetable and My Artists ask for the home later.
				expect(mockUserService.ensureLoaded).toHaveBeenCalledWith('ja')
				expect(result).toBe('/concerts/ev-1')
				expect(mockOnboarding.finish).toHaveBeenCalled()
				expect(mockEa.publish).toHaveBeenCalledWith(
					new GuestMigrationRequested('u1'),
				)
				// Without the flag the Timetable shows neither the celebration
				// overlay nor the PostSignupDialog later.
				expect(storage.getItem('postSignup.shown')).toBeNull()
			})

			it('ignores a return path that leaves the app', async () => {
				mockAuth.handleCallback = vi
					.fn()
					.mockResolvedValue(concertPageUser('//evil.example.com/x'))

				const result = await sut.canLoad({}, {} as RouteNode)

				expect(result).toBe('/timetable')
			})

			it('prefers a forced re-auth return-to over the sign-up return path', async () => {
				mockAuth.handleCallback = vi
					.fn()
					.mockResolvedValue(concertPageUser('/concerts/ev-1'))
				mockAuth.takeReturnTo = vi.fn().mockReturnValue('/tickets')

				const result = await sut.canLoad({}, {} as RouteNode)

				expect(result).toBe('/tickets')
			})
		})

		// @spec components/infrastructure/fan/web/global/post-signup-dialog "Dialog shown after first signup"
		it('a NEW no-home account still migrates and shows postSignup (sign-up flow; migration fires regardless of home; created=true)', async () => {
			// New account where the visitor skipped home selection: guestHome is
			// absent, and ensureLoaded reports
			// created=true. Arriving via the sign-up
			// flow, the migration trigger and the postSignup flag MUST still fire.
			mockAuth.handleCallback = vi
				.fn()
				.mockResolvedValue(authUser('new@example.com', 'signup'))
			mockUserService.ensureLoaded = vi
				.fn()
				.mockResolvedValue({ user: mockUserService.current, created: true })

			storage.removeItem('postSignup.shown')
			const result = await sut.canLoad({}, {} as RouteNode)

			expect(mockUserService.ensureLoaded).toHaveBeenCalled()
			// Migration published with the provisioned user id → migration runs.
			expect(mockEa.publish).toHaveBeenCalledWith(
				new GuestMigrationRequested('u1'),
			)
			// Identified first, so the merge's report belongs to the account.
			const analytics = container.get(IAnalyticsService)
			expect(analytics.identify).toHaveBeenCalledWith('u1')
			expect(
				vi.mocked(analytics.identify).mock.invocationCallOrder[0],
			).toBeLessThan(mockEa.publish.mock.invocationCallOrder[0])
			expect(storage.getItem('postSignup.shown')).toBe('pending')
			expect(result).toBe('/timetable')
		})

		// @spec components/infrastructure/fan/web/global/post-signup-dialog "Dialog not shown on subsequent logins"
		it('a RETURNING sign-in DOES migrate (guest follows heal in-session) but does NOT set postSignup', async () => {
			// created=false → no postSignup flag, even though ensureLoaded hydrates
			// a user. Migration STILL fires: a returning user who browsed
			// anonymously and signed in must not lose their guest follows in-session
			// (FollowStore is receipt-guarded + idempotent, so this is safe).
			mockAuth.handleCallback = vi
				.fn()
				.mockResolvedValue(authUser('returning@example.com'))
			mockUserService.ensureLoaded = vi
				.fn()
				.mockResolvedValue({ user: mockUserService.current, created: false })

			storage.removeItem('postSignup.shown')
			const result = await sut.canLoad({}, {} as RouteNode)

			expect(mockUserService.ensureLoaded).toHaveBeenCalled()
			// Migration fires on sign-in too (Correction 1).
			expect(mockEa.publish).toHaveBeenCalledWith(
				new GuestMigrationRequested('u1'),
			)
			// But no new-account dialog (Correction 2).
			expect(result).toBe('/timetable')
			expect(storage.getItem('postSignup.shown')).toBeNull()
		})

		// @spec components/infrastructure/fan/web/global/post-signup-dialog "Sign-in with an empty local cache does not trigger the dialog"
		it('a RETURNING sign-in with an EMPTY local cache (created=true) does NOT set postSignup', async () => {
			// A returning user on a new browser/device, with cleared storage, or
			// after guest-then-sign-in: whatever `created` reports (here true, as
			// if the account had just been provisioned), the sign-in flow carries
			// NO sign-up marker, so the celebration MUST stay suppressed.
			mockAuth.handleCallback = vi
				.fn()
				.mockResolvedValue(authUser('returning@example.com'))
			mockUserService.ensureLoaded = vi
				.fn()
				.mockResolvedValue({ user: mockUserService.current, created: true })

			storage.removeItem('postSignup.shown')
			const result = await sut.canLoad({}, {} as RouteNode)

			expect(mockUserService.ensureLoaded).toHaveBeenCalled()
			expect(storage.getItem('postSignup.shown')).toBeNull()
			expect(result).toBe('/timetable')
		})

		// @spec components/infrastructure/fan/web/global/post-signup-dialog "Sign Up chosen with an existing account"
		it('a fan with an account who chooses Sign Up owes no celebration', async () => {
			mockAuth.handleCallback = vi
				.fn()
				.mockResolvedValue(authUser('returning@example.com', 'signup'))
			mockUserService.ensureLoaded = vi
				.fn()
				.mockResolvedValue({ user: mockUserService.current, created: false })

			storage.removeItem('postSignup.shown')
			await sut.canLoad({}, {} as RouteNode)

			expect(storage.getItem('postSignup.shown')).toBeNull()
		})

		it('a callback MISSING the flow marker fails closed — no postSignup even when created=true', async () => {
			// Robustness per design D3: an older in-flight redirect started before
			// this signal existed, or a direct /auth/callback hit, arrives with no
			// marker. Treat it as NOT sign-up (fail closed) — at worst a brand-new
			// user misses the one-time confetti; no returning user is ever celebrated.
			mockAuth.handleCallback = vi
				.fn()
				.mockResolvedValue(authUser('someone@example.com'))
			mockUserService.ensureLoaded = vi
				.fn()
				.mockResolvedValue({ user: mockUserService.current, created: true })

			storage.removeItem('postSignup.shown')
			const result = await sut.canLoad({}, {} as RouteNode)

			expect(storage.getItem('postSignup.shown')).toBeNull()
			expect(result).toBe('/timetable')
		})

		it('redirects to timetable on error if already authenticated', async () => {
			mockAuth.handleCallback = vi
				.fn()
				.mockRejectedValue(new Error('callback error'))
			mockAuth.isAuthenticated = true

			const result = await sut.canLoad({}, {} as RouteNode)

			expect(result).toBe('/timetable')
			expect(sut.failed).toBe(false)
		})

		it('shows error when callback fails and not authenticated', async () => {
			mockAuth.handleCallback = vi
				.fn()
				.mockRejectedValue(new Error('auth failed'))
			mockAuth.isAuthenticated = false

			const result = await sut.canLoad({}, {} as RouteNode)

			expect(result).toBe(true)
			expect(sut.failed).toBe(true)
		})

		it('surfaces ensureLoaded errors as a login failure', async () => {
			mockAuth.handleCallback = vi
				.fn()
				.mockResolvedValue(authUser('new@example.com'))
			mockUserService.ensureLoaded = vi
				.fn()
				.mockRejectedValue(new Error('server error'))

			const result = await sut.canLoad({}, {} as RouteNode)

			expect(result).toBe(true)
			expect(sut.failed).toBe(true)
		})

		it('delegates onboarding completion to merge service (not call complete directly)', async () => {
			mockAuth.handleCallback = vi
				.fn()
				.mockResolvedValue(authUser('user@example.com'))

			const result = await sut.canLoad({}, {} as RouteNode)

			expect(mockOnboarding.finish).toHaveBeenCalled()
			expect(mockUserStore.clearGuest).toHaveBeenCalled()
			expect(result).toBe('/timetable')
		})

		// Coverage for the mid-session sign-in setLocale block. This is the
		// only code path that applies the backend `preferred_language` to
		// i18n for a session that started anonymous and then signed in —
		// UserHydrationTask (AppTask.activating) ran once at boot when the
		// user was still unauthenticated and won't re-fire on this redirect.
		// Without these tests, a regression that removes or mis-conditions
		// this block leaves users browsing in their pre-auth detected locale
		// until a hard reload, with no signal from the test suite.
		describe('applies backend preferredLanguage to i18n after sign-in', () => {
			// @spec stories/sign-up-or-sign-in "Returning fan signs in on a new device"
			it('calls setLocale when preferredLanguage differs from current locale', async () => {
				mockAuth.handleCallback = vi
					.fn()
					.mockResolvedValue(authUser('returning@example.com'))
				// Default mock i18n locale is 'ja'; ensureLoaded resolves a
				// user whose stored language is 'en' — the guard
				// ('en' !== 'ja') should fire setLocale('en').
				mockUserService.ensureLoaded = vi.fn().mockImplementation(async () => {
					mockUserService.current = {
						id: 'u1',
						preferredLanguage: 'en',
					} as unknown as import('../../src/entities/user').User
					return { user: mockUserService.current, created: false }
				})

				const result = await sut.canLoad({}, {} as RouteNode)

				expect(mockI18n.setLocale).toHaveBeenCalledWith('en')
				// Saved on this device, so a later sign-out opens in it.
				expect(storage.getItem(StorageKeys.language)).toBe('en')
				// The existing account is used as it is: no Create with the
				// device's language or a home, and no home is asked for.
				expect(mockUserService.current?.preferredLanguage).toBe('en')
				expect(result).toBe('/timetable')
			})

			it('does NOT call setLocale when preferredLanguage matches the current locale', async () => {
				mockAuth.handleCallback = vi
					.fn()
					.mockResolvedValue(authUser('returning@example.com'))
				// preferredLanguage matches the mock locale 'ja' — guard
				// short-circuits and setLocale stays untouched.
				mockUserService.ensureLoaded = vi.fn().mockImplementation(async () => {
					mockUserService.current = {
						id: 'u1',
						preferredLanguage: 'ja',
					} as unknown as import('../../src/entities/user').User
					return { user: mockUserService.current, created: false }
				})

				const result = await sut.canLoad({}, {} as RouteNode)

				expect(mockI18n.setLocale).not.toHaveBeenCalled()
				expect(result).toBe('/timetable')
			})

			it('does NOT call setLocale when preferredLanguage is unsupported', async () => {
				mockAuth.handleCallback = vi
					.fn()
					.mockResolvedValue(authUser('returning@example.com'))
				// A future migration or loosened backend validation could
				// leak an unsupported code into the DB. We skip the
				// setLocale call (i18next would silently fall back to
				// fallbackLng with no bundle, leaving the UI blank) and log
				// a warning instead.
				mockUserService.ensureLoaded = vi.fn().mockImplementation(async () => {
					mockUserService.current = {
						id: 'u1',
						preferredLanguage: 'fr',
					} as unknown as import('../../src/entities/user').User
					return { user: mockUserService.current, created: false }
				})

				const result = await sut.canLoad({}, {} as RouteNode)

				expect(mockI18n.setLocale).not.toHaveBeenCalled()
				expect(result).toBe('/timetable')
			})
		})
	})
})

describe('SignInCallbackRoute page', () => {
	async function render(lng: 'ja' | 'en', error: Error) {
		const auth = createMockAuth({ isAuthenticated: false })
		auth.handleCallback = vi.fn().mockRejectedValue(error)
		const fixture = await createFixture
			.html('<sign-in-callback-route></sign-in-callback-route>')
			.deps(
				I18nConfiguration.customize((options) => {
					options.initOptions = {
						lng,
						fallbackLng: 'ja',
						resources: { ja: { translation: ja }, en: { translation: en } },
					}
				}),
				Registration.instance(IAnalyticsService, createMockAnalytics()),
				Registration.instance(IAuthService, auth),
				Registration.instance(IUserStore, createMockUserStore()),
				Registration.instance(IOnboardingService, createMockOnboarding()),
				Registration.instance(IAppConfig, createMockAppConfig()),
				SignInCallbackRoute,
			)
			.build().started
		const host = fixture.appHost.querySelector('sign-in-callback-route')
		if (!host) throw new Error('sign-in-callback-route did not render')
		const vm = CustomElement.for<SignInCallbackRoute>(host).viewModel
		await vm.canLoad({}, {} as RouteNode)
		await tasksSettled()
		return { fixture, host }
	}

	// @spec components/infrastructure/fan/web/global/error-messages "Sign-in callback fails"
	it('shows the fixed failure copy and the link home, not the error text', async () => {
		const { fixture, host } = await render(
			'ja',
			new Error('No matching state found in storage'),
		)

		expect(host.querySelector('page-error p')?.textContent).toBe(
			'サインインできませんでした。ホームに戻って、もう一度お試しください。',
		)
		expect(host.querySelector('a.callback-home-link')?.textContent).toBe(
			'ホームに戻る',
		)
		expect(host.textContent).not.toContain('No matching state')
		await fixture.stop(true)
	})

	it('shows the copy in English for a fan using English', async () => {
		const { fixture, host } = await render('en', new Error('invalid_grant'))

		expect(host.querySelector('page-error p')?.textContent).toBe(
			'Could not sign in. Return home and try again.',
		)
		expect(host.querySelector('a.callback-home-link')?.textContent).toBe(
			'Return home',
		)
		expect(host.textContent).not.toContain('invalid_grant')
		await fixture.stop(true)
	})
})

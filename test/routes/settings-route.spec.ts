import type { I18N } from '@aurelia/i18n'
import { IRouter } from '@aurelia/router'
import { Code, ConnectError } from '@connectrpc/connect'
import { DI, IEventAggregator, Registration } from 'aurelia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { StorageKeys } from '../../src/constants/storage-keys'
import { IAnalyticsService } from '../../src/lib/analytics/analytics-service'
import { ConsentChanged } from '../../src/lib/consent/consent-changed'
import { createTestContainer } from '../helpers/create-container'
import { createMockFollowPlanStore } from '../helpers/mock-rpc-clients'

const mockIAuthService = DI.createInterface('IAuthService')
const mockIUserStore = DI.createInterface('IUserStore')
const mockINotificationManager = DI.createInterface('INotificationManager')
const mockIPushService = DI.createInterface('IPushService')
class MockSessionEndedError extends Error {}
const mockIIdentityVerificationService = DI.createInterface(
	'IIdentityVerificationService',
)
const mockIFollowPlanStore = DI.createInterface('IFollowPlanStore')

vi.mock('../../src/services/auth-service', () => ({
	IAuthService: mockIAuthService,
}))
vi.mock('../../src/services/user-store', () => ({
	IUserStore: mockIUserStore,
}))
vi.mock('../../src/services/notification-manager', () => ({
	INotificationManager: mockINotificationManager,
}))
vi.mock('../../src/services/push-service', () => ({
	IPushService: mockIPushService,
	SessionEndedError: MockSessionEndedError,
}))
vi.mock('../../src/services/follow-plan-store', () => ({
	IFollowPlanStore: mockIFollowPlanStore,
}))
vi.mock('../../src/services/identity-verification-service', () => ({
	IIdentityVerificationService: mockIIdentityVerificationService,
}))

const { SettingsRoute } =
	await import('../../src/routes/settings/settings-route')

describe('SettingsRoute', () => {
	let sut: InstanceType<typeof SettingsRoute>
	let mockRouter: { load: ReturnType<typeof vi.fn> }
	let capture: ReturnType<typeof vi.fn>
	let mockAuth: {
		isAuthenticated: boolean
		user: { profile: Record<string, unknown> } | null
		signOut: ReturnType<typeof vi.fn>
		signIn: ReturnType<typeof vi.fn>
		signUp: ReturnType<typeof vi.fn>
	}
	// Lightweight stand-in for the real UserStore: it is the single owner of
	// both the authenticated User entity (current / updatePreferredLanguage /
	// refresh / clear, absorbed from the former UserService)
	// AND the guest home/language slice. Its getters resolve the same
	// observable sources (its own `current` / guest fields / mockAuth) the
	// production store uses, so the SettingsRoute getters that delegate to the
	// store — plus the guest changeLocale write-through — exercise the same
	// resolution logic under test.
	let mockUserStore: {
		current:
			| {
					id: string
					email?: string
					emailVerified?: boolean
					home?: { level1: string }
					preferredLanguage?: string
			  }
			| undefined
		guestHome: string | null
		readonly currentHome: string | null
		readonly currentLanguage: string
		setGuestHome: ReturnType<typeof vi.fn>
		refresh: ReturnType<typeof vi.fn>
		clear: ReturnType<typeof vi.fn>
		updatePreferredLanguage: ReturnType<typeof vi.fn>
	}
	// Alias to the merged store so the existing entity-bootstrap assertions
	// (mockUser.current / updatePreferredLanguage / refresh /
	// clear) read naturally against the one IUserStore the route injects.
	let mockUser: typeof mockUserStore
	let mockNotification: { permission: string }
	let mockPush: {
		getBrowserSubscription: ReturnType<typeof vi.fn>
		existsOnBackend: ReturnType<typeof vi.fn>
		createFrom: ReturnType<typeof vi.fn>
		create: ReturnType<typeof vi.fn>
		delete: ReturnType<typeof vi.fn>
		resolvePushState: ReturnType<typeof vi.fn>
	}
	let mockEa: { publish: ReturnType<typeof vi.fn> }
	const mockIdentityVerifications = {
		current: undefined,
		failure: null,
		get: vi.fn().mockResolvedValue(undefined),
		start: vi.fn(),
		takeVerifiedNotice: () => false,
	}

	beforeEach(() => {
		mockAuth = {
			isAuthenticated: true,
			user: { profile: {} },
			signOut: vi.fn().mockResolvedValue(undefined),
			signIn: vi.fn().mockResolvedValue(undefined),
			signUp: vi.fn().mockResolvedValue(undefined),
		}
		mockUserStore = {
			current: {
				id: 'user-uuid-1',
				email: 'fan@example.com',
				emailVerified: true,
				preferredLanguage: 'ja',
			},
			guestHome: null,
			get currentHome(): string | null {
				return mockAuth.isAuthenticated
					? (mockUserStore.current?.home?.level1 ?? null)
					: mockUserStore.guestHome
			},
			get currentLanguage(): string {
				if (mockAuth.isAuthenticated) {
					return mockUserStore.current?.preferredLanguage ?? 'ja'
				}
				// Single source of truth: the guest locale is the active i18n
				// locale, mirrored from the detector's `language` key that
				// changeLocale writes explicitly — no separate guest.language key.
				return localStorage.getItem('language') ?? 'ja'
			},
			setGuestHome: vi.fn((code: string) => {
				mockUserStore.guestHome = code
			}),
			refresh: vi.fn(async () => mockUserStore.current),
			clear: vi.fn(),
			updatePreferredLanguage: vi.fn(async (lang: string) => {
				if (mockUserStore.current) {
					mockUserStore.current = {
						...mockUserStore.current,
						preferredLanguage: lang,
					}
				}
				return mockUserStore.current
			}),
		}
		mockUser = mockUserStore
		mockNotification = { permission: 'default' }
		mockPush = {
			getBrowserSubscription: vi.fn().mockResolvedValue(null),
			existsOnBackend: vi.fn().mockResolvedValue(false),
			createFrom: vi.fn().mockResolvedValue(undefined),
			create: vi.fn().mockResolvedValue('https://push.example.com/endpoint'),
			delete: vi.fn().mockResolvedValue(undefined),
			resolvePushState: vi.fn().mockResolvedValue('needs-permission'),
		}
		mockEa = { publish: vi.fn() }
		mockRouter = { load: vi.fn().mockResolvedValue(undefined) }

		const container = createTestContainer(
			Registration.instance(mockIAuthService, mockAuth),
			Registration.instance(mockIUserStore, mockUserStore),
			Registration.instance(mockINotificationManager, mockNotification),
			Registration.instance(mockIPushService, mockPush),
			Registration.instance(IEventAggregator, mockEa),
			Registration.instance(IRouter, mockRouter),
			Registration.instance(mockIFollowPlanStore, createMockFollowPlanStore()),
			Registration.instance(
				mockIIdentityVerificationService,
				mockIdentityVerifications,
			),
		)
		container.register(SettingsRoute)
		sut = container.get(SettingsRoute)
		capture = container.get(IAnalyticsService).capture as ReturnType<
			typeof vi.fn
		>
	})

	afterEach(() => {
		vi.restoreAllMocks()
		localStorage.clear()
	})

	describe('loading', () => {
		it('reads the User again on opening', () => {
			sut.loading()

			expect(mockUser.refresh).toHaveBeenCalledOnce()
		})

		it('shows the email and verification state of the User', () => {
			expect(sut.email).toBe('fan@example.com')
			expect(sut.emailVerified).toBe(true)
			expect(sut.emailActionKey).toBe('settings.changeEmail')

			mockUser.current = {
				id: 'user-uuid-1',
				email: 'new@example.com',
				emailVerified: false,
			}

			expect(sut.email).toBe('new@example.com')
			expect(sut.emailVerified).toBe(false)
			expect(sut.emailActionKey).toBe('settings.confirmEmail')
		})

		it('reads the User again when the fan returns to the tab, until detached', () => {
			sut.attached()
			const visibility = vi.spyOn(document, 'visibilityState', 'get')

			visibility.mockReturnValue('hidden')
			document.dispatchEvent(new Event('visibilitychange'))
			expect(mockUser.refresh).not.toHaveBeenCalled()

			visibility.mockReturnValue('visible')
			document.dispatchEvent(new Event('visibilitychange'))
			expect(mockUser.refresh).toHaveBeenCalledOnce()

			sut.detaching()
			document.dispatchEvent(new Event('visibilitychange'))
			expect(mockUser.refresh).toHaveBeenCalledOnce()
		})

		it('opens the sheet from the email row', () => {
			const show = vi.fn()
			sut.emailVerificationSheet = { show } as never

			sut.openEmailVerification()

			expect(show).toHaveBeenCalledExactlyOnceWith()
		})

		// @spec components/infrastructure/fan/web/route/settings "The row shows the account's home area"
		it('derives currentHome from userService.current.home (no loading() copy)', async () => {
			// currentHome is a computed getter — set userService.current.home
			// and the getter reflects it on next read. loading() is intentionally
			// not required to surface the value (no local mirror).
			mockUser.current = { id: 'user-uuid-1', home: { level1: 'JP-13' } }
			expect(sut.currentHome).toBe('tokyo')
		})

		// @spec components/infrastructure/fan/web/route/settings "The row shows the account's home area"
		it('returns null currentHome when userService.current has no home', async () => {
			// Authenticated route: no guest-storage fallback. If hydration has
			// not populated home, the getter is null (UI renders 'Not set').
			mockUser.current = { id: 'user-uuid-1' }
			expect(sut.currentHome).toBeNull()
		})

		// @spec components/infrastructure/fan/web/global/i18n "A venue outside Japan"
		it('names the country of a home outside Japan, never its code', () => {
			mockUser.current = { id: 'user-uuid-1', home: { level1: 'US-CA' } }
			expect(sut.currentHomeKey).toBe('settings.homeCountry')
			expect(sut.homeCountry).toBe('アメリカ合衆国')
		})

		it('shows no home for a code whose country has no name', () => {
			mockUser.current = { id: 'user-uuid-1', home: { level1: 'XX-99' } }
			expect(sut.currentHomeKey).toBe('settings.notSet')
		})

		// The push toggle state is now resolved by the push-service recovery pass
		// (resolvePushState), which owns the browser⇄backend reconciliation matrix
		// (covered in push-service.spec.ts). These tests assert the route maps that
		// resolved state onto the toggle + error surfacing.
		// @spec components/infrastructure/fan/web/route/settings "Toggle state on page load — subscribed on this browser"
		// @spec components/infrastructure/fan/web/route/settings "Self-heal on settings page load"
		// @spec components/infrastructure/fan/web/route/settings "Toggle state on page load — browser has subscription but backend does not (self-heal)"
		// @spec components/infrastructure/fan/web/route/settings "Auto re-subscribe when browser has no subscription but permission is granted"
		// The browser⇄backend matrix itself is covered in push-service.spec.ts;
		// here the route asks for it with the account loaded and maps the result.
		it('sets toggle ON when recovery resolves enabled', async () => {
			mockPush.resolvePushState.mockResolvedValue('enabled')
			await sut.loading()
			expect(sut.notificationsEnabled).toBe(true)
			expect(mockPush.resolvePushState).toHaveBeenCalledWith(true)
			expect(mockEa.publish).not.toHaveBeenCalled()
		})

		// @spec components/infrastructure/fan/web/route/settings "No self-heal when browser has no subscription"
		// @spec components/infrastructure/fan/web/route/settings "Toggle state on page load — not subscribed on this browser"
		it('sets toggle OFF when recovery needs permission (re-enable affordance stays)', async () => {
			mockPush.resolvePushState.mockResolvedValue('needs-permission')
			await sut.loading()
			expect(sut.notificationsEnabled).toBe(false)
			expect(mockEa.publish).not.toHaveBeenCalled()
		})

		// @spec components/infrastructure/fan/web/route/settings "Self-heal failure degrades to OFF"
		it('sets toggle OFF and surfaces a Snack when recovery errors', async () => {
			mockPush.resolvePushState.mockResolvedValue('error')
			await sut.loading()
			expect(sut.notificationsEnabled).toBe(false)
			expect(mockEa.publish).toHaveBeenCalledTimes(1)
		})
	})

	describe('selectLanguage', () => {
		it('changes locale and closes selector', async () => {
			await sut.loading()
			sut.languageSelectorOpen = true
			await sut.selectLanguage('en')
			expect(mockUser.updatePreferredLanguage).toHaveBeenCalledWith('en')
			expect(sut.currentLocale).toBe('en')
			expect(sut.languageSelectorOpen).toBe(false)
		})

		it('does nothing when selecting current locale', async () => {
			// loading() must run first so currentLocale is sourced from
			// userService.current.preferredLanguage = 'ja'. Otherwise the
			// guard would compare against the class-field default ('') and
			// erroneously fire the RPC, giving the test false confidence.
			await sut.loading()
			sut.languageSelectorOpen = true
			await sut.selectLanguage('ja')
			expect(mockUser.updatePreferredLanguage).not.toHaveBeenCalled()
			expect(mockEa.publish).not.toHaveBeenCalled()
			expect(sut.languageSelectorOpen).toBe(false)
		})

		it('says so in the sheet and leaves the locale unchanged on ConnectError', async () => {
			await sut.loading()
			mockUser.updatePreferredLanguage.mockRejectedValueOnce(
				new ConnectError('rate limited', Code.ResourceExhausted),
			)
			sut.languageSelectorOpen = true

			await sut.selectLanguage('en')

			expect(sut.languageFailure).toMatchObject({
				what: 'settings.languageChangeError',
				reason: 'failure.tooMany.title',
			})
			expect(mockEa.publish).not.toHaveBeenCalled()
			expect(sut.currentLocale).toBe('ja') // unchanged
			expect(sut.languageSelectorOpen).toBe(true)
		})

		// @spec components/infrastructure/fan/web/route/settings "The change fails unexpectedly"
		it('rethrows non-ConnectError and keeps the sheet open so the failure is not masked', async () => {
			await sut.loading()
			const bug = new TypeError('missing dep')
			mockUser.updatePreferredLanguage.mockRejectedValueOnce(bug)
			sut.languageSelectorOpen = true

			await expect(sut.selectLanguage('en')).rejects.toBe(bug)
			expect(mockEa.publish).not.toHaveBeenCalled()
			// Sheet stays open: a programmer error must not look like a
			// successful dismissal with the row still showing the old language.
			expect(sut.languageSelectorOpen).toBe(true)
		})
	})

	describe('currentLocale getter', () => {
		it('derives currentLocale from preferredLanguage when present', () => {
			mockUser.current = { id: 'user-uuid-1', preferredLanguage: 'en' }
			expect(sut.currentLocale).toBe('en')
		})

		it('falls back to normalized i18n.getLocale() when preferredLanguage is absent', () => {
			// A response without a language must not blank the row: the getter
			// must surface the active i18n locale rather than empty string —
			// otherwise no selector option would highlight.
			mockUser.current = { id: 'user-uuid-1' }
			expect(sut.currentLocale).toBe('ja') // mock i18n default
		})

		it('reflects userService.current changes WITHOUT loading() re-run (single source of truth)', () => {
			// Regression for the desync that mirrored state caused on
			// 2026-05-25: changing the entity must be visible immediately
			// through the getter, with no manual re-copy step.
			mockUser.current = { id: 'user-uuid-1', preferredLanguage: 'ja' }
			expect(sut.currentLocale).toBe('ja')
			mockUser.current = { id: 'user-uuid-1', preferredLanguage: 'en' }
			expect(sut.currentLocale).toBe('en')
		})
	})

	describe('onHomeSelected', () => {
		it('is a notification-only handler — HomeAreaSelector owns the userService.updateHome call', () => {
			// The old behavior wrote `currentHome` directly here; that has
			// moved into the derived getter. Calling onHomeSelected with
			// arbitrary code must NOT mutate observable state — the only
			// observable effect is a log line (asserted by absence of state
			// change rather than positive assertion to avoid coupling to
			// logger internals).
			mockUser.current = { id: 'user-uuid-1' }
			Object.assign(mockUserStore, {
				updateHome: vi.fn().mockResolvedValue(undefined),
			})
			const before = sut.currentHome
			void sut.onHomeSelected('JP-13')
			expect(sut.currentHome).toBe(before)
		})
	})

	describe('home area persistence (the caller owns it)', () => {
		// @spec components/infrastructure/fan/web/global/i18n "Display home area in region setup"
		// @spec components/infrastructure/fan/web/route/settings "A signed-in fan changes the home area"
		it("saves a signed-in fan's home with UserService.SetHome", async () => {
			mockAuth.isAuthenticated = true
			const updateHome = vi.fn().mockResolvedValue(undefined)
			Object.assign(mockUserStore, { updateHome })

			await sut.onHomeSelected('JP-13')

			expect(updateHome).toHaveBeenCalledExactlyOnceWith(
				expect.objectContaining({ countryCode: 'JP', level1: 'JP-13' }),
			)
			expect(mockUserStore.setGuestHome).not.toHaveBeenCalled()
			expect(localStorage.getItem('guest.home')).toBeNull()
			expect(capture).toHaveBeenCalledWith(
				'home_area.chosen',
				expect.objectContaining({ surface: 'settings' }),
			)
		})

		// @spec components/infrastructure/fan/web/route/settings "The home area cannot be saved"
		it('rejects when SetHome fails, so the selector tells it and stays open', async () => {
			mockAuth.isAuthenticated = true
			const updateHome = vi.fn().mockRejectedValue(new Error('unavailable'))
			Object.assign(mockUserStore, { updateHome })

			await expect(sut.onHomeSelected('JP-13')).rejects.toThrow('unavailable')

			expect(mockEa.publish).not.toHaveBeenCalled()
		})

		// @spec components/infrastructure/fan/web/route/settings "A guest changes the home area"
		it("saves a guest's home as the guest home, without an RPC", async () => {
			mockAuth.isAuthenticated = false
			const updateHome = vi.fn()
			Object.assign(mockUserStore, { updateHome })

			await sut.onHomeSelected('JP-13')

			// The user store writes it to localStorage under guest.home
			// (user-store.spec "persists the guest home via the dedicated key").
			expect(mockUserStore.setGuestHome).toHaveBeenCalledExactlyOnceWith(
				'JP-13',
			)
			expect(updateHome).not.toHaveBeenCalled()
		})
	})

	describe('toggleNotifications', () => {
		// @spec components/infrastructure/fan/web/route/settings "Toggling notifications ON"
		it('creates and enables when toggling on with granted permission', async () => {
			mockNotification.permission = 'granted'
			sut.notificationsEnabled = false

			await sut.toggleNotifications()

			expect(mockPush.create).toHaveBeenCalledOnce()
			expect(sut.notificationsEnabled).toBe(true)
		})

		it('keeps toggle OFF when create returns null (permission denied)', async () => {
			mockPush.create.mockResolvedValue(null)
			sut.notificationsEnabled = false

			await sut.toggleNotifications()

			expect(mockPush.create).toHaveBeenCalledOnce()
			expect(sut.notificationsEnabled).toBe(false)
		})

		it('deletes the current browser subscription when toggling off', async () => {
			sut.notificationsEnabled = true

			await sut.toggleNotifications()

			expect(mockPush.delete).toHaveBeenCalledWith()
			expect(sut.notificationsEnabled).toBe(false)
		})

		// @spec components/infrastructure/fan/web/route/settings "subscribe() throws during enable"
		it('reflects OFF and surfaces the failure when subscribe() throws', async () => {
			mockPush.create.mockRejectedValue(
				new DOMException('denied', 'NotAllowedError'),
			)
			sut.notificationsEnabled = false

			await sut.toggleNotifications()

			expect(sut.notificationsEnabled).toBe(false)
			expect(mockEa.publish).toHaveBeenCalledTimes(1)
		})

		it('reflects OFF and says nothing when the session ended meanwhile', async () => {
			mockPush.create.mockRejectedValue(new MockSessionEndedError())
			sut.notificationsEnabled = false

			await sut.toggleNotifications()

			expect(sut.notificationsEnabled).toBe(false)
			expect(mockEa.publish).not.toHaveBeenCalled()
		})

		// @spec components/infrastructure/fan/web/route/settings "Toggle state is not cached in localStorage"
		it('neither reads nor writes a localStorage flag for the toggle', async () => {
			localStorage.setItem('userNotificationsEnabled', 'true')
			mockPush.resolvePushState.mockResolvedValue('needs-permission')

			await sut.loading()
			// The stale flag does not turn the toggle on.
			expect(sut.notificationsEnabled).toBe(false)

			localStorage.removeItem('userNotificationsEnabled')
			await sut.toggleNotifications()
			expect(sut.notificationsEnabled).toBe(true)
			expect(localStorage.getItem('userNotificationsEnabled')).toBeNull()
			expect(Object.values(StorageKeys)).not.toContain(
				'userNotificationsEnabled',
			)
		})

		it('prevents concurrent toggles', async () => {
			mockPush.create.mockImplementation(
				() => new Promise((r) => setTimeout(() => r('ep'), 100)),
			)

			const p1 = sut.toggleNotifications()
			const p2 = sut.toggleNotifications()
			await Promise.all([p1, p2])

			expect(mockPush.create).toHaveBeenCalledOnce()
		})

		it('skips toggle when the account is not loaded yet', async () => {
			mockUser.current = undefined
			sut.notificationsEnabled = false

			await sut.toggleNotifications()

			expect(mockPush.create).not.toHaveBeenCalled()
			expect(mockPush.delete).not.toHaveBeenCalled()
		})
	})

	describe('signOut', () => {
		const answer = (confirmed: boolean) =>
			({ ask: vi.fn(async () => confirmed) }) as unknown as NonNullable<
				InstanceType<typeof SettingsRoute>['signOutConfirm']
			>

		it('calls auth signOut once confirmed, whose SignedOut event clears the stores', async () => {
			sut.signOutConfirm = answer(true)
			await sut.signOut()
			expect(mockAuth.signOut).toHaveBeenCalledOnce()
		})

		// @spec components/infrastructure/fan/web/route/settings "Sign out cancelled"
		it('does nothing when the fan cancels the confirmation', async () => {
			sut.signOutConfirm = answer(false)
			await sut.signOut()
			expect(mockAuth.signOut).not.toHaveBeenCalled()
		})
	})

	describe('openLegal', () => {
		// Regression guard for AUR3174: linking to the legal pages from the
		// Settings routing context must go through the root router with an
		// ABSOLUTE path. A relative instruction or a `load`/`href` attribute
		// resolves against `/settings` (→ `/settings/legal/terms`), which has no
		// route and fails. See SettingsRoute.openLegal.
		it.each(['/legal/terms', '/legal/privacy', '/legal/licenses'])(
			'navigates to %s via the root router',
			async (path) => {
				await sut.openLegal(path)

				expect(mockRouter.load).toHaveBeenCalledWith(path)
				expect(path.startsWith('/legal/')).toBe(true)
			},
		)
	})

	describe('guest mode', () => {
		function buildGuestSut() {
			mockAuth.isAuthenticated = false
			mockAuth.user = null
			const container = createTestContainer(
				Registration.instance(mockIAuthService, mockAuth),
				Registration.instance(mockIUserStore, mockUserStore),
				Registration.instance(mockINotificationManager, mockNotification),
				Registration.instance(mockIPushService, mockPush),
				Registration.instance(IEventAggregator, mockEa),
				Registration.instance(IRouter, mockRouter),
				Registration.instance(
					mockIFollowPlanStore,
					createMockFollowPlanStore(),
				),
				Registration.instance(
					mockIIdentityVerificationService,
					mockIdentityVerifications,
				),
			)
			container.register(SettingsRoute)
			return container.get(SettingsRoute)
		}

		it('signIn() starts the OIDC sign-in flow', async () => {
			const guestSut = buildGuestSut()
			await guestSut.signIn()
			expect(mockAuth.signIn).toHaveBeenCalledOnce()
		})

		it('signUp() starts the OIDC sign-up flow', async () => {
			const guestSut = buildGuestSut()
			await guestSut.signUp()
			expect(mockAuth.signUp).toHaveBeenCalledOnce()
		})

		it('signIn() asks the hosted login for the language the page shows', async () => {
			const guestSut = buildGuestSut()
			await guestSut.signIn()
			expect(mockAuth.signIn).toHaveBeenCalledWith({
				uiLocales: 'ja',
				source: 'settings',
			})
		})

		// @spec components/infrastructure/fan/web/global/i18n "Sign up in English"
		it('signUp() asks the hosted sign-up for English when the page shows English', async () => {
			const guestSut = buildGuestSut()
			// The page now shows English (the same I18N the route reads).
			const { i18n } = guestSut as unknown as { i18n: I18N }
			await i18n.setLocale('en')
			await guestSut.signUp()
			expect(mockAuth.signUp).toHaveBeenCalledWith({
				uiLocales: 'en',
				source: 'settings',
			})
		})

		it('language change does not call the backend RPC for a guest', async () => {
			const guestSut = buildGuestSut()
			await guestSut.selectLanguage('en')
			expect(mockUser.updatePreferredLanguage).not.toHaveBeenCalled()
		})

		it('guest language change persists to the single language key and the selector reflects it (reactive)', async () => {
			const guestSut = buildGuestSut()
			// Before the change the guest has made no explicit choice; the
			// selector highlight falls back to the active i18n locale ('ja').
			expect(guestSut.currentLocale).toBe('ja')

			await guestSut.selectLanguage('en')

			// changeLocale's guest path persists to the single `language` key (the
			// i18next detector cache). The store derives the guest selector
			// highlight from the active i18n locale (mirrored from that key), so the
			// Settings selector binding reflects the new language immediately and can
			// never disagree with the rendered UI.
			expect(localStorage.getItem('language')).toBe('en')
			expect(guestSut.currentLocale).toBe('en')
		})
	})

	describe('opt-out toggle binding', () => {
		it('both toggles default ON (opt-out model)', () => {
			expect(sut.consent.analytics).toBe(true)
			expect(sut.consent.sessionReplay).toBe(true)
		})

		it('reflects an external opt-out change with no component-local mirror', () => {
			expect(sut.consent.analytics).toBe(true)
			// External change — no Settings toggle handler is involved.
			sut.consent.revoke('analytics')
			// The template binds `consent.analytics` directly, so the toggle
			// reflects the new value without any manual re-sync in the component.
			expect(sut.consent.analytics).toBe(false)
		})

		it('handleAnalyticsToggle writes through to the consent service', () => {
			expect(sut.consent.analytics).toBe(true)
			sut.handleAnalyticsToggle()
			expect(sut.consent.analytics).toBe(false)
			sut.handleAnalyticsToggle()
			expect(sut.consent.analytics).toBe(true)
		})

		it('handleSessionReplayToggle writes through independently of analytics', () => {
			expect(sut.consent.sessionReplay).toBe(true)
			sut.handleSessionReplayToggle()
			expect(sut.consent.sessionReplay).toBe(false)
			// Analytics is unaffected by toggling session replay.
			expect(sut.consent.analytics).toBe(true)
		})

		it('turning Session replay off tells the analytics service, with Analytics still on', () => {
			// @spec components/infrastructure/fan/web/route/settings "User disables session replay but keeps event analytics"
			// The Settings half: the toggle publishes the new consent. What the
			// analytics service does with it (recording stops, events and the
			// identity stay) is checked in analytics-service.spec.ts.
			sut.handleSessionReplayToggle()

			expect(mockEa.publish).toHaveBeenCalledOnce()
			const [event] = mockEa.publish.mock.calls[0]
			expect(event).toBeInstanceOf(ConsentChanged)
			expect(event.state).toEqual({ analytics: true, sessionReplay: false })
		})
	})

	describe('isIOS', () => {
		afterEach(() => {
			// Drop any own-property override, restoring the prototype getter.
			delete (navigator as { userAgent?: string }).userAgent
		})

		it('is false on a non-iOS user agent', () => {
			expect(sut.isIOS).toBe(false)
		})

		it('is true on an iPhone user agent', () => {
			Object.defineProperty(navigator, 'userAgent', {
				configurable: true,
				get: () => 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)',
			})
			expect(sut.isIOS).toBe(true)
		})
	})
})

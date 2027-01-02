import { Signals } from '@aurelia/i18n'
import { tasksSettled } from '@aurelia/runtime'
import { createFixture } from '@aurelia/testing'
import { Code, ConnectError } from '@connectrpc/connect'
import { IEventAggregator, Registration } from 'aurelia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { IEmailVerificationRpcClient } from '../../src/adapter/rpc/client/email-verification-client'
import { IUserRpcClient } from '../../src/adapter/rpc/client/user-client'
import type { User } from '../../src/entities/user'
import { IAuthService } from '../../src/services/auth-service'
import { AccountLoadFailed } from '../../src/services/events/account-load-failed'
import { HomeChanged } from '../../src/services/events/home-changed'
import { SignedOut } from '../../src/services/events/signed-out'
import { UserLoaded } from '../../src/services/events/user-loaded'
import { runUserHydration } from '../../src/services/user-hydration-task'
import { IUserStore, UserStore } from '../../src/services/user-store'
import { createTestContainer } from '../helpers/create-container'
import { createMockAuth } from '../helpers/mock-auth'

// Dedicated guest key for the home slice. Kept in sync with guest-storage.ts.
// The anonymous locale is NOT stored here — it lives solely in the i18next
// detector's own 'language' cache (single source of truth).
const GUEST_HOME_KEY = 'guest.home'
// The i18next-browser-languagedetector's own active-locale cache key.
const DETECTOR_LANGUAGE_KEY = 'language'

// Auth-bootstrap fixtures (absorbed from the former UserServiceClient suite).
const oidcSubject = 'oidc-sub-abc'
const internalID = 'user-uuid-1'
const userEmail = 'u@test.com'

const stubUser: User = {
	id: internalID,
	email: userEmail,
	emailVerified: true,
	preferredLanguage: 'ja',
}

type LocaleSubscriber = (payload: {
	oldLocale: string
	newLocale: string
}) => void

function makeEa() {
	let localeSubscriber: LocaleSubscriber | undefined
	let signedOutSubscriber: ((e: SignedOut) => void) | undefined
	const ea = {
		subscribe: vi.fn((channel: unknown, cb: LocaleSubscriber) => {
			if (channel === Signals.I18N_EA_CHANNEL) localeSubscriber = cb
			if (channel === SignedOut)
				signedOutSubscriber = cb as unknown as (e: SignedOut) => void
			return { dispose: vi.fn() }
		}),
		publish: vi.fn(),
	}
	return {
		ea,
		// Simulate i18n publishing a locale change on its EA channel.
		emitLocaleChange(newLocale: string): void {
			localeSubscriber?.({ oldLocale: 'ja', newLocale })
		},
		// Simulate AuthService publishing SignedOut.
		emitSignedOut(ended = new SignedOut('signed_out')): void {
			signedOutSubscriber?.(ended)
		},
	}
}

// Simple auth stub for the guest/getter tests that only need isAuthenticated.
function makeAuth(isAuthenticated: boolean): IAuthService {
	return { isAuthenticated } as unknown as IAuthService
}

// Auth stub carrying OIDC profile claims (sub/email) for the bootstrap tests
// that exercise the Get → Create recovery.
function makeAuthWithProfile(opts?: { email?: string | null }) {
	const profile: { sub: string; email?: string } = { sub: oidcSubject }
	if (opts?.email !== null) {
		profile.email = opts?.email ?? userEmail
	}
	return createMockAuth({
		isAuthenticated: true,
		user: { profile } as never,
	})
}

function makeRpcClient() {
	return {
		get: vi.fn(),
		create: vi.fn(),
		update: vi.fn(),
		setHome: vi.fn(),
		setPreferredLanguage: vi.fn(),
	}
}

// UserStore now OWNS both the guest home slice (hydrating from localStorage on
// construction) AND the authenticated User entity (the Get→Create chain +
// write-through updates, absorbed from the former UserService). Seed the
// dedicated guest home key BEFORE building so the store's @observable field
// picks it up. The anonymous locale has no store-owned key — it is derived from
// the active i18n locale via the reactive `i18nLocale` mirror.
function seedGuest(opts?: { home?: string | null }) {
	if (opts?.home != null) localStorage.setItem(GUEST_HOME_KEY, opts.home)
}

function build(opts: {
	auth: IAuthService
	rpc?: ReturnType<typeof makeRpcClient>
	emailVerifications?: { confirm: ReturnType<typeof vi.fn> }
}) {
	const { ea, emitLocaleChange, emitSignedOut } = makeEa()
	const rpc = opts.rpc ?? makeRpcClient()
	const container = createTestContainer(
		Registration.instance(IAuthService, opts.auth),
		Registration.instance(IUserRpcClient, rpc as never),
		Registration.instance(
			IEmailVerificationRpcClient,
			(opts.emailVerifications ?? { confirm: vi.fn() }) as never,
		),
		Registration.instance(IEventAggregator, ea as never),
	)
	container.register(Registration.singleton(IUserStore, UserStore))
	const store = container.get(IUserStore)
	return { store, container, emitLocaleChange, emitSignedOut, ea, rpc }
}

const notFound = () => new ConnectError('no user', Code.NotFound)

describe('UserStore', () => {
	beforeEach(() => {
		localStorage.clear()
	})

	afterEach(() => {
		vi.restoreAllMocks()
		sessionStorage.clear()
		localStorage.clear()
	})

	describe('currentLanguage — guest', () => {
		it('derives from the active i18n locale (single source of truth)', () => {
			const { store } = build({ auth: makeAuth(false) })
			// createTestContainer's mock i18n.getLocale() defaults to 'ja'. The
			// guest locale is the reactive `i18nLocale` mirror — no separate
			// guest.language key shadows it.
			expect(store.currentLanguage).toBe('ja')
		})

		it('exposes no guest-language storage surface', () => {
			const { store } = build({ auth: makeAuth(false) })
			// The redundant `guest.language` plumbing is gone.
			expect('guestLanguage' in store).toBe(false)
			expect('setGuestLanguage' in store).toBe(false)
		})
	})

	describe('currentLanguage — authenticated', () => {
		it('reads preferredLanguage from current', () => {
			const { store } = build({ auth: makeAuth(true) })
			store.current = { id: 'u', preferredLanguage: 'en' } as User
			expect(store.currentLanguage).toBe('en')
		})

		it('normalizes a non-supported backend tag to a supported code', () => {
			const { store } = build({ auth: makeAuth(true) })
			store.current = { id: 'u', preferredLanguage: 'en-US' } as User
			// 'en-US' is not in SUPPORTED_LANGUAGES; normalize so the selector
			// still highlights the 'en' option.
			expect(store.currentLanguage).toBe('en')
		})

		it('falls back to the i18n mirror until the account has loaded', () => {
			const { store, rpc } = build({ auth: makeAuth(true) })

			// Surfaces the active locale ('ja' from the mock i18n) ...
			expect(store.currentLanguage).toBe('ja')
			// ... and is a PURE projection: reading it issues no RPC.
			expect(rpc.setPreferredLanguage).not.toHaveBeenCalled()
		})
	})

	describe('currentLanguage — reactive i18n mirror', () => {
		it('re-resolves the guest fallback when the i18n locale changes', () => {
			const { store, emitLocaleChange } = build({ auth: makeAuth(false) })
			expect(store.currentLanguage).toBe('ja')

			// Guest never set an explicit language, so the store tracks the
			// active locale via the observable i18n mirror (not a render-time
			// getLocale() read).
			emitLocaleChange('en')
			expect(store.currentLanguage).toBe('en')
		})
	})

	describe('currentLanguage — one observable source', () => {
		// @spec components/infrastructure/fan/web/global/i18n "Guest language exposed as observable"
		it('notifies a binding when the guest language changes, without a getLocale() read', async () => {
			const { store, emitLocaleChange } = build({ auth: makeAuth(false) })
			const fixture = await createFixture(
				'<span textcontent.bind="store.currentLanguage"></span>',
				class Host {
					public store = store
				},
			).started
			expect(fixture.appHost.textContent).toBe('ja')

			// i18n restores and changes the anonymous locale (the `language` key)
			// and publishes the change; the bound text follows it with no manual
			// mirror and no render-time getLocale() read.
			emitLocaleChange('en')
			await tasksSettled()

			expect(fixture.appHost.textContent).toBe('en')
			await fixture.stop(true)
		})

		// @spec components/infrastructure/fan/web/global/i18n "Unified resolution across auth states"
		it("resolves the signed-in fan's preferredLanguage and the guest's active locale through the same getter", () => {
			const authed = build({ auth: makeAuth(true) }).store
			authed.current = { id: 'u', preferredLanguage: 'en' } as User
			const guest = build({ auth: makeAuth(false) }).store

			// Callers read `currentLanguage` alone; the store picks the source.
			expect(authed.currentLanguage).toBe('en')
			expect(guest.currentLanguage).toBe('ja')
		})
	})

	describe('currentHome', () => {
		it('reads from the authenticated user entity', () => {
			const { store } = build({ auth: makeAuth(true) })
			store.current = { id: 'u', home: { level1: 'JP-13' } } as User
			expect(store.currentHome).toBe('JP-13')
		})

		it('reads from the observable guest source for a guest', () => {
			seedGuest({ home: 'JP-27' })
			const { store } = build({ auth: makeAuth(false) })
			expect(store.currentHome).toBe('JP-27')
		})

		it('reflects a guest home change via setGuestHome', () => {
			const { store } = build({ auth: makeAuth(false) })
			expect(store.currentHome).toBeNull()

			store.setGuestHome('JP-13')
			expect(store.currentHome).toBe('JP-13')
			// Persisted through the guestHomeChanged write-through.
			expect(localStorage.getItem(GUEST_HOME_KEY)).toBe('JP-13')
		})
	})

	describe('needsHome', () => {
		it('asks a guest who has not chosen a home, and not one who has', () => {
			const { store } = build({ auth: makeAuth(false) })
			expect(store.needsHome).toBe(true)
			store.setGuestHome('JP-13')
			expect(store.needsHome).toBe(false)
		})

		it('keeps asking a signed-in fan until the account has a home', async () => {
			const rpc = makeRpcClient()
			rpc.setHome.mockResolvedValue({
				...stubUser,
				home: { countryCode: 'JP', level1: 'JP-13' },
			})
			const { store } = build({ auth: makeAuthWithProfile(), rpc })
			store.current = { ...stubUser, home: undefined } as User

			// Leaving the sheet saves nothing, so every later visit asks again.
			expect(store.needsHome).toBe(true)
			expect(store.needsHome).toBe(true)

			await store.saveHome('JP-13')
			expect(rpc.setHome).toHaveBeenCalledWith(
				expect.objectContaining({ countryCode: 'JP', level1: 'JP-13' }),
			)
			expect(store.needsHome).toBe(false)
		})

		it('does not ask a signed-in fan whose account has not loaded', () => {
			const { store } = build({ auth: makeAuthWithProfile() })
			store.current = undefined
			expect(store.needsHome).toBe(false)
		})

		it('announces a saved home so cached concert lanes are dropped', async () => {
			const rpc = makeRpcClient()
			rpc.setHome.mockResolvedValue({
				...stubUser,
				home: { countryCode: 'JP', level1: 'JP-13' },
			})
			const signedIn = build({ auth: makeAuthWithProfile(), rpc })
			await signedIn.store.saveHome('JP-13')
			expect(signedIn.ea.publish).toHaveBeenCalledWith(expect.any(HomeChanged))

			const guest = build({ auth: makeAuth(false) })
			guest.store.saveHome('JP-27')
			expect(guest.ea.publish).toHaveBeenCalledWith(expect.any(HomeChanged))
		})

		it('saves a guest choice on the device without an RPC', async () => {
			const rpc = makeRpcClient()
			const { store } = build({ auth: makeAuth(false), rpc })

			await store.saveHome('JP-27')

			expect(rpc.setHome).not.toHaveBeenCalled()
			expect(localStorage.getItem(GUEST_HOME_KEY)).toBe('JP-27')
		})
	})

	// Round-trip against the REAL guest-storage key for the home slice, plus the
	// single-source locale contract: the store never writes a `guest.language`
	// key and clearGuest never touches the detector's 'language' cache.
	describe('guest slice — real localStorage round-trip', () => {
		// @spec stories/merge-guest-data-on-signup "Home area selection stored locally"
		it('persists the guest home via the dedicated key', () => {
			const { store } = build({ auth: makeAuth(false) })

			store.setGuestHome('JP-13')
			// guestHomeChanged() write-through hits the real saveHome.
			expect(localStorage.getItem(GUEST_HOME_KEY)).toBe('JP-13')
			expect(store.currentHome).toBe('JP-13')
		})

		it('clearGuestViewState() keeps the guest home for the account and the detector cache', () => {
			// Seed the detector's own active-locale cache (written by
			// i18next-browser-languagedetector, NOT the store).
			localStorage.setItem(DETECTOR_LANGUAGE_KEY, 'en')

			const { store } = build({ auth: makeAuth(false) })
			store.setGuestHome('JP-13')

			store.clearGuestViewState()
			// The home area stays until the User is loaded ...
			expect(localStorage.getItem(GUEST_HOME_KEY)).toBe('JP-13')
			// ... and the detector's 'language' cache survives, so a cancelled
			// login does not lose the chosen UI language.
			expect(localStorage.getItem(DETECTOR_LANGUAGE_KEY)).toBe('en')
		})

		// @spec components/infrastructure/fan/web/global/page-help "Help-seen flags cleared on fresh onboarding"
		// @spec components/infrastructure/fan/web/global/page-help "Seen guide moments are kept at sign-up"
		it('clearGuestViewState() clears the hype snack flags and keeps the seen guide moments', () => {
			localStorage.setItem('onboarding.hypeSnackSeen:away', '1')
			localStorage.setItem('guide.seen:myArtists.tier', '1')
			localStorage.setItem('guide.discoveryViewSwapped', '1')
			const { store } = build({ auth: makeAuth(false) })

			store.clearGuestViewState()

			expect(localStorage.getItem('onboarding.hypeSnackSeen:away')).toBeNull()
			expect(localStorage.getItem('guide.seen:myArtists.tier')).toBe('1')
			expect(localStorage.getItem('guide.discoveryViewSwapped')).toBe('1')
		})

		// @spec components/infrastructure/fan/web/route/discovery "Signing in, signing up or signing out clears the kept filter"
		it('clearGuestViewState() (before sign-in, after sign-up) forgets the Concerts view filter', () => {
			localStorage.setItem(
				'discovery.concertsFilter',
				JSON.stringify({ areaCode: 'JP-27', datePreset: 'weekend' }),
			)
			const { store } = build({ auth: makeAuth(false) })

			store.clearGuestViewState()

			expect(localStorage.getItem('discovery.concertsFilter')).toBeNull()
		})

		it('sign-out forgets the Concerts view filter', () => {
			localStorage.setItem(
				'discovery.concertsFilter',
				JSON.stringify({ areaCode: 'JP-27', datePreset: null }),
			)
			const { emitSignedOut } = build({ auth: makeAuth(true) })

			emitSignedOut()

			expect(localStorage.getItem('discovery.concertsFilter')).toBeNull()
		})

		it('sign-out forgets an email verification sheet left to sign in', () => {
			sessionStorage.setItem('emailVerification.resume', '{}')
			const { emitSignedOut } = build({ auth: makeAuth(true) })

			emitSignedOut()

			expect(sessionStorage.getItem('emailVerification.resume')).toBeNull()
		})

		// @spec components/infrastructure/fan/web/route/tickets "Design forgotten on sign-out"
		it('sign-out forgets the designs picked for the virtual tickets', () => {
			localStorage.setItem(
				'tickets.presets',
				JSON.stringify({ 'ticket-1': 'rock' }),
			)
			const { emitSignedOut } = build({ auth: makeAuth(true) })

			emitSignedOut()

			expect(localStorage.getItem('tickets.presets')).toBeNull()
		})
	})

	// These exercise the auth-bootstrap chain that runs on every authed boot and
	// the signup/signin path: Get for the signed-in caller, the idempotent
	// Create when Get answers NotFound, and the write-through updates. No
	// request names the user (unify-ticket-sales design D15), and nothing is
	// cached in localStorage.

	describe('ensureLoaded', () => {
		it('reads the caller User with Get (no user id)', async () => {
			const rpc = makeRpcClient()
			rpc.get.mockResolvedValue(stubUser)
			const { store } = build({ auth: makeAuthWithProfile(), rpc })

			const result = await store.ensureLoaded('ja')

			expect(rpc.get).toHaveBeenCalledWith()
			expect(rpc.create).not.toHaveBeenCalled()
			// The guest's home is not applied to the existing account.
			expect(rpc.setHome).not.toHaveBeenCalled()
			expect(result).toEqual(stubUser)
			expect(localStorage.length).toBe(0)
		})

		it('creates the User when Get answers NotFound', async () => {
			const rpc = makeRpcClient()
			rpc.get.mockRejectedValue(notFound())
			rpc.create.mockResolvedValue(stubUser)
			const { store } = build({ auth: makeAuthWithProfile(), rpc })

			const result = await store.ensureLoaded('ja')

			expect(rpc.create).toHaveBeenCalledWith(
				userEmail,
				'ja',
				undefined,
				undefined,
			)
			expect(result).toEqual(stubUser)
		})

		it('returns no user when there is no User and no email in the JWT claims', async () => {
			const rpc = makeRpcClient()
			rpc.get.mockRejectedValue(notFound())
			const { store } = build({
				auth: makeAuthWithProfile({ email: null }),
				rpc,
			})

			const result = await store.ensureLoaded('ja')

			expect(result).toBeUndefined()
			expect(rpc.create).not.toHaveBeenCalled()
		})

		it('returns the in-memory user without re-issuing Get on subsequent calls', async () => {
			const rpc = makeRpcClient()
			rpc.get.mockResolvedValue(stubUser)
			const { store } = build({ auth: makeAuthWithProfile(), rpc })

			await store.ensureLoaded('ja')
			const second = await store.ensureLoaded('ja')

			expect(rpc.get).toHaveBeenCalledTimes(1)
			expect(second).toEqual(stubUser)
		})

		it('rethrows any error from Get other than NotFound without creating', async () => {
			const rpc = makeRpcClient()
			rpc.get.mockRejectedValue(new ConnectError('down', Code.Unavailable))
			const { store } = build({ auth: makeAuthWithProfile(), rpc })

			await expect(store.ensureLoaded('ja')).rejects.toThrow(/down/)
			expect(rpc.create).not.toHaveBeenCalled()
		})
	})

	describe('ensureLoaded overtaken by a sign-out', () => {
		it('does not put the User back when the read answers after it', async () => {
			const rpc = makeRpcClient()
			let answer: (user: unknown) => void = () => {}
			rpc.get.mockImplementationOnce(
				() =>
					new Promise((resolve) => {
						answer = resolve
					}),
			)
			const { store } = build({ auth: makeAuthWithProfile(), rpc })
			const loading = store.ensureLoaded('ja')

			store.clear()
			answer(stubUser)

			expect(await loading).toBeUndefined()
			expect(store.current).toBeUndefined()
		})
	})

	describe('ensureLoaded with a guest home', () => {
		it('creates a new User with the guest home', async () => {
			const rpc = makeRpcClient()
			rpc.get.mockRejectedValue(notFound())
			rpc.create.mockResolvedValue(stubUser)
			seedGuest({ home: 'JP-13' })
			const { store } = build({ auth: makeAuthWithProfile(), rpc })
			const home = { countryCode: 'JP', level1: 'JP-13' }

			const result = await store.ensureLoaded('ja')

			expect(rpc.create).toHaveBeenCalledWith(
				'u@test.com',
				'ja',
				home,
				undefined,
			)
			expect(result).toEqual(stubUser)
		})

		// @spec stories/merge-guest-data-on-signup "Identity already has an account"
		// @spec stories/sign-up-or-sign-in "Registration Callback for an already registered identity"
		it('returns an existing User as stored (returning identity tapping Sign up)', async () => {
			const rpc = makeRpcClient()
			rpc.get.mockResolvedValue(stubUser)
			seedGuest({ home: 'JP-13' })
			const { store } = build({ auth: makeAuthWithProfile(), rpc })

			const result = await store.ensureLoaded('ja')

			expect(rpc.create).not.toHaveBeenCalled()
			// The guest's home is not applied to the existing account.
			expect(rpc.setHome).not.toHaveBeenCalled()
			expect(result).toEqual(stubUser)
		})
	})

	// @spec stories/sign-up-or-sign-in "Account registered while the callback runs"
	it('uses the account Create returns unchanged when it was registered meanwhile', async () => {
		const registered = {
			...stubUser,
			preferredLanguage: 'en',
			home: { countryCode: 'JP', level1: 'JP-27' },
		} as User
		seedGuest({ home: 'JP-13' })
		const rpc = makeRpcClient()
		rpc.get.mockRejectedValue(notFound())
		// The idempotent Create answers with the other device's account.
		rpc.create.mockResolvedValue(registered)
		const { store } = build({ auth: makeAuthWithProfile(), rpc })

		await store.ensureLoaded('ja')

		expect(store.current).toBe(registered)
		expect(rpc.setHome).not.toHaveBeenCalled()
		expect(rpc.setPreferredLanguage).not.toHaveBeenCalled()
		expect(localStorage.getItem(GUEST_HOME_KEY)).toBeNull()
	})

	it.each([
		['created', true],
		['loaded', false],
	])('says whether the account was %s by this session', async (_, isNew) => {
		const rpc = makeRpcClient()
		if (isNew) {
			rpc.get.mockRejectedValue(notFound())
			rpc.create.mockResolvedValue(stubUser)
		} else {
			rpc.get.mockResolvedValue(stubUser)
		}
		const { store, ea } = build({ auth: makeAuthWithProfile(), rpc })

		await store.ensureLoaded('ja')

		const loaded = ea.publish.mock.calls
			.map(([message]) => message)
			.filter((message) => message instanceof UserLoaded)
		expect(loaded.map((event) => event.isNewAccount)).toEqual([isNew])
	})

	// @spec components/infrastructure/fan/web/global/analytics "Three failed tries"
	it('tells a failed load once in a session, however often it is tried', async () => {
		const rpc = makeRpcClient()
		rpc.get.mockRejectedValue(new ConnectError('down', Code.Unavailable))
		const { store, ea } = build({ auth: makeAuthWithProfile(), rpc })

		for (let i = 0; i < 3; i++) {
			await expect(store.ensureLoaded('ja')).rejects.toThrow()
		}

		expect(rpc.get).toHaveBeenCalledTimes(3)
		expect(
			ea.publish.mock.calls.filter(([m]) => m instanceof AccountLoadFailed),
		).toHaveLength(1)
	})

	// A sign-in callback that cannot load or create the account leaves early and
	// keeps the guest home on the device; sign-out or the next start settles it.
	describe('a home area left by a failed sign-in', () => {
		const tokyo = { countryCode: 'JP', level1: 'JP-13' }

		/** The failed callback, then the next start of the app on the same device. */
		async function failSignIn(rpc: ReturnType<typeof makeRpcClient>) {
			seedGuest({ home: 'JP-13' })
			const { store, emitSignedOut } = build({
				auth: makeAuthWithProfile(),
				rpc,
			})
			await expect(store.ensureLoaded('ja')).rejects.toThrow()
			expect(localStorage.getItem(GUEST_HOME_KEY)).toBe('JP-13')
			return { store, emitSignedOut }
		}

		async function startAgain(rpc: ReturnType<typeof makeRpcClient>) {
			const app = build({ auth: makeAuthWithProfile(), rpc })
			await runUserHydration(app.container)
			return app.store
		}

		// @spec stories/merge-guest-data-on-signup "Home area left by a failed sign-in is gone after sign-out"
		it('is removed at sign-out, so the next visitor has no home area', async () => {
			const rpc = makeRpcClient()
			rpc.get.mockRejectedValue(new ConnectError('down', Code.Unavailable))
			const { emitSignedOut } = await failSignIn(rpc)

			emitSignedOut()
			await tasksSettled()

			expect(localStorage.getItem(GUEST_HOME_KEY)).toBeNull()
			const next = build({ auth: makeAuth(false) }).store
			expect(next.currentHome).toBeNull()
			expect(next.needsHome).toBe(true)
		})

		// @spec stories/merge-guest-data-on-signup "Account created at the next start"
		it('is saved with the account created at the next start', async () => {
			const rpc = makeRpcClient()
			rpc.get.mockRejectedValue(notFound())
			rpc.create
				.mockRejectedValueOnce(new ConnectError('down', Code.Unavailable))
				.mockResolvedValue({ ...stubUser, home: tokyo })
			await failSignIn(rpc)

			await startAgain(rpc)
			await tasksSettled()

			expect(rpc.create).toHaveBeenLastCalledWith(
				userEmail,
				'ja',
				tokyo,
				undefined,
			)
			expect(localStorage.getItem(GUEST_HOME_KEY)).toBeNull()
		})

		// @spec stories/merge-guest-data-on-signup "Existing account keeps its home area"
		it('leaves the home area of an existing account and is removed at the next start', async () => {
			const osaka = { countryCode: 'JP', level1: 'JP-27' }
			const rpc = makeRpcClient()
			rpc.get
				.mockRejectedValueOnce(new ConnectError('down', Code.Unavailable))
				.mockResolvedValue({ ...stubUser, home: osaka })
			await failSignIn(rpc)

			const store = await startAgain(rpc)
			await tasksSettled()

			expect(store.currentHome).toBe('JP-27')
			expect(rpc.create).not.toHaveBeenCalled()
			expect(rpc.setHome).not.toHaveBeenCalled()
			expect(localStorage.getItem(GUEST_HOME_KEY)).toBeNull()
		})
	})

	// sessionStorage is this tab's own: no other tab can clear it.
	it("forgets this tab's unfinished verification when another account took over", () => {
		sessionStorage.setItem('emailVerification.resume', '{}')
		const { emitSignedOut } = build({ auth: makeAuth(true) })

		emitSignedOut(new SignedOut('elsewhere', true))

		expect(sessionStorage.getItem('emailVerification.resume')).toBeNull()
	})

	describe('a write that answers', () => {
		function loadedEvents(ea: { publish: ReturnType<typeof vi.fn> }) {
			return ea.publish.mock.calls.filter(([m]) => m instanceof UserLoaded)
		}

		it('ends a failed load and counts as the first load', async () => {
			const rpc = makeRpcClient()
			rpc.get.mockRejectedValue(new ConnectError('down', Code.Unavailable))
			rpc.setPreferredLanguage.mockResolvedValue(stubUser)
			const { store, ea } = build({ auth: makeAuthWithProfile(), rpc })
			await expect(store.ensureLoaded('ja')).rejects.toThrow()

			await store.updatePreferredLanguage('ja')

			expect(store.loadFailure).toBeNull()
			expect(loadedEvents(ea)).toHaveLength(1)
		})

		it('after its session ended changes nothing', async () => {
			const rpc = makeRpcClient()
			let answer: (user: User) => void = () => {}
			rpc.setPreferredLanguage.mockReturnValue(
				new Promise<User>((done) => {
					answer = done
				}),
			)
			const { store, ea, emitSignedOut } = build({
				auth: makeAuthWithProfile(),
				rpc,
			})
			const write = store.updatePreferredLanguage('en')

			emitSignedOut()
			answer(stubUser)
			await write

			expect(store.current).toBeUndefined()
			expect(loadedEvents(ea)).toHaveLength(0)
		})
	})

	describe('updateHome', () => {
		it('calls SetHome with the home only and replaces current', async () => {
			const rpc = makeRpcClient()
			const updated = {
				...stubUser,
				home: { countryCode: 'JP', level1: 'JP-13' },
			}
			rpc.setHome.mockResolvedValue(updated)
			const { store } = build({ auth: makeAuthWithProfile(), rpc })

			await store.updateHome({ countryCode: 'JP', level1: 'JP-13' })

			expect(rpc.setHome).toHaveBeenCalledWith({
				countryCode: 'JP',
				level1: 'JP-13',
			})
			expect(store.current).toBe(updated)
		})

		it('patches current.home locally when the RPC returns an empty payload', async () => {
			// The settings UI reads userStore.current.home immediately after the
			// RPC resolves. If the backend omits the user field (valid proto3
			// default), wiping current with undefined would clear the rest of the
			// session's profile. The write-through patch must preserve everything
			// except home.
			const rpc = makeRpcClient()
			rpc.get.mockResolvedValue(stubUser)
			rpc.setHome.mockResolvedValue(undefined)
			const { store } = build({ auth: makeAuthWithProfile(), rpc })
			await store.ensureLoaded('ja')

			const result = await store.updateHome({
				countryCode: 'JP',
				level1: 'JP-13',
			})

			expect(result?.home?.level1).toBe('JP-13')
			expect(result?.home?.countryCode).toBe('JP')
			expect(store.current?.id).toBe(internalID)
		})
	})

	describe('updatePreferredLanguage', () => {
		it('replaces current with the populated User the RPC returns', async () => {
			const rpc = makeRpcClient()
			const updated = { ...stubUser, preferredLanguage: 'en' } as User
			rpc.setPreferredLanguage.mockResolvedValue(updated)
			rpc.get.mockResolvedValue(stubUser)
			const { store } = build({ auth: makeAuthWithProfile(), rpc })
			await store.ensureLoaded('ja')

			const result = await store.updatePreferredLanguage('en')

			expect(rpc.setPreferredLanguage).toHaveBeenCalledWith('en')
			expect(result).toBe(updated)
			expect(store.current).toBe(updated)
		})

		it('patches current.preferredLanguage locally when the RPC returns an empty payload', async () => {
			const rpc = makeRpcClient()
			rpc.setPreferredLanguage.mockResolvedValue(undefined)
			rpc.get.mockResolvedValue(stubUser)
			const { store } = build({ auth: makeAuthWithProfile(), rpc })
			await store.ensureLoaded('ja')
			expect(store.current?.preferredLanguage).toBe('ja')

			const result = await store.updatePreferredLanguage('en')

			expect(result?.preferredLanguage).toBe('en')
			expect(store.current?.preferredLanguage).toBe('en')
			expect(store.current?.id).toBe(internalID)
		})
	})

	describe('refresh', () => {
		it('replaces current with the User the server returns', async () => {
			const rpc = makeRpcClient()
			const verified = { ...stubUser, emailVerified: true }
			rpc.get.mockResolvedValue(verified)
			const { store } = build({ auth: makeAuthWithProfile(), rpc })

			const result = await store.refresh()

			expect(result).toBe(verified)
			expect(store.current).toBe(verified)
		})

		it('keeps current when the server returns no User', async () => {
			const rpc = makeRpcClient()
			rpc.get.mockResolvedValueOnce(stubUser).mockResolvedValue(undefined)
			const { store } = build({ auth: makeAuthWithProfile(), rpc })
			await store.refresh()

			await store.refresh()

			expect(store.current).toBe(stubUser)
		})
	})

	describe('confirmEmail', () => {
		it('stands against a read that was asked for before it and answers after', async () => {
			const rpc = makeRpcClient()
			let answer: (user: unknown) => void = () => {}
			rpc.get.mockImplementationOnce(
				() =>
					new Promise((resolve) => {
						answer = resolve
					}),
			)
			const confirmed = { ...stubUser, emailVerified: true }
			const { store } = build({
				auth: makeAuthWithProfile(),
				rpc,
				emailVerifications: { confirm: vi.fn().mockResolvedValue(confirmed) },
			})
			const read = store.refresh()

			await store.confirmEmail('123456')
			answer({ ...stubUser, emailVerified: false })

			expect(await read).toBe(confirmed)
			expect(store.current).toBe(confirmed)
		})

		it('replaces current with the User holding the confirmed address', async () => {
			const confirmed = {
				...stubUser,
				email: 'new@example.com',
				emailVerified: true,
			}
			const confirm = vi.fn().mockResolvedValue(confirmed)
			const { store } = build({
				auth: makeAuthWithProfile(),
				emailVerifications: { confirm },
			})

			await store.confirmEmail('123456')

			expect(confirm).toHaveBeenCalledWith('123456')
			expect(store.current).toBe(confirmed)
		})
	})

	describe('updatePersonalDetails', () => {
		it('calls Update with the given fields and replaces current', async () => {
			const rpc = makeRpcClient()
			const updated = { ...stubUser, phoneNumber: '+819098765432' }
			rpc.update.mockResolvedValue(updated)
			const { store } = build({ auth: makeAuthWithProfile(), rpc })

			const result = await store.updatePersonalDetails({
				phoneNumber: '+819098765432',
			})

			expect(rpc.update).toHaveBeenCalledWith({ phoneNumber: '+819098765432' })
			expect(result).toBe(updated)
			expect(store.current).toBe(updated)
		})
	})

	describe('sign-out', () => {
		it('forgets the in-memory User on SignedOut', async () => {
			const rpc = makeRpcClient()
			rpc.get.mockResolvedValue(stubUser)
			const { store, emitSignedOut } = build({
				auth: makeAuthWithProfile(),
				rpc,
			})
			await store.ensureLoaded('ja')
			expect(store.current).toBe(stubUser)

			emitSignedOut()

			expect(store.current).toBeUndefined()
		})

		it('resolves the same account again on the next sign-in', async () => {
			const rpc = makeRpcClient()
			rpc.get.mockResolvedValue(stubUser)
			const { store, emitSignedOut } = build({
				auth: makeAuthWithProfile(),
				rpc,
			})
			await store.ensureLoaded('ja')
			emitSignedOut()

			const again = await store.ensureLoaded('ja')

			expect(rpc.get).toHaveBeenCalledTimes(2)
			expect(rpc.create).not.toHaveBeenCalled()
			expect(again).toEqual(stubUser)
		})

		it('leaves the kept referral code on the device', () => {
			// A referral link's code is not account data: it stays across
			// sign-out until it expires (OpenSpec `referral-attribution`, D7).
			const kept = JSON.stringify({
				code: 'member-a',
				seriesId: 's1',
				expireTime: Date.now() + 1000,
			})
			localStorage.setItem('referral', kept)
			const { emitSignedOut } = build({ auth: makeAuthWithProfile() })

			emitSignedOut()

			expect(localStorage.getItem('referral')).toBe(kept)
			localStorage.removeItem('referral')
		})
	})
})

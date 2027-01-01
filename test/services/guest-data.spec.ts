/**
 * The guest's data across the sign-in boundary, with the real UserStore and
 * FollowStore on the real localStorage and one event aggregator, so what is
 * asserted is what stays on the device and what reaches the account.
 */
import { I18N } from '@aurelia/i18n'
import type { RouteNode } from '@aurelia/router'
import { IRouter } from '@aurelia/router'
import { Code, ConnectError } from '@connectrpc/connect'
import { IEventAggregator, INode, Registration } from 'aurelia'
import { UserManager } from 'oidc-client-ts'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { IFollowRpcClient } from '../../src/adapter/rpc/client/follow-client'
import { IUserRpcClient } from '../../src/adapter/rpc/client/user-client'
import {
	loadHypeSnackSeen,
	saveHypeSnackSeen,
} from '../../src/adapter/storage/onboarding-storage'
import type { Artist } from '../../src/entities/artist'
import { SignInCallbackRoute } from '../../src/routes/sign-in-callback/sign-in-callback-route'
import { WelcomeRoute } from '../../src/routes/welcome/welcome-route'
import { followAccountLoad } from '../../src/services/account-first-load'
import { IAnimationPreference } from '../../src/services/animation-preference'
import { IAuthService } from '../../src/services/auth-service'
import { IConcertStore } from '../../src/services/concert-store'
import { SignedOut } from '../../src/services/events/signed-out'
import { IFollowPlanStore } from '../../src/services/follow-plan-store'
import { IFollowStore } from '../../src/services/follow-store'
import { IHapticService } from '../../src/services/haptic-service'
import { IOnboardingService } from '../../src/services/onboarding-service'
import { IPromptCardService } from '../../src/services/prompt-card-service'
import { IPushService } from '../../src/services/push-service'
import { ITicketJourneyStore } from '../../src/services/ticket-journey-store'
import { IUserStore } from '../../src/services/user-store'
import { createTestContainer } from '../helpers/create-container'
import { createMockRouter } from '../helpers/mock-router'

// Only the real AuthService uses it; every other case runs on a fake auth.
vi.mock('oidc-client-ts')

const HOME_KEY = 'guest.home'
const FOLLOWS_KEY = 'guest.followedArtists'
const NAME_KEY = 'guest.displayName'
const email = 'fan@example.com'

const artist = (id: string): Artist =>
	({ id, name: `Artist ${id}`, mbid: '' }) as Artist

const storedFollows = () =>
	JSON.parse(localStorage.getItem(FOLLOWS_KEY) ?? '[]') as {
		artist: Artist
		hype: string
		hypeSetBy: string
	}[]

function createApp({ realAuthService = false } = {}) {
	const auth = {
		isAuthenticated: false,
		ready: Promise.resolve(),
		user: null as { profile: { email: string; sub: string } } | null,
		handleCallback: vi.fn(async () => {
			auth.isAuthenticated = true
			auth.user = { profile: { email, sub: 'sub-1' } }
			return auth.user
		}),
		signIn: vi.fn(async () => {}),
		signedInThisLoad: false,
		takeReturnTo: vi.fn(() => null),
	}
	const userRpc = {
		get: vi.fn().mockRejectedValue(new ConnectError('none', Code.NotFound)),
		create: vi.fn(
			async (
				_email: string,
				lang: string,
				home: unknown,
				displayName?: string,
			) => ({
				id: 'u1',
				email,
				preferredLanguage: lang,
				home,
				displayName,
			}),
		),
		setHome: vi.fn(),
		setPreferredLanguage: vi.fn(),
	}
	const followRpc = {
		list: vi.fn(async () => []),
		follow: vi.fn(async (_id: string) => {}),
		unfollow: vi.fn(async (_id: string) => {}),
		setHype: vi.fn(async (_id: string, _hype: string) => {}),
	}
	const container = createTestContainer(
		...(realAuthService
			? []
			: [Registration.instance(IAuthService, auth as never)]),
		Registration.instance(IUserRpcClient, userRpc as never),
		Registration.instance(IFollowRpcClient, followRpc as never),
		Registration.instance(IConcertStore, {
			invalidateFollowerCache: vi.fn(),
			forgetRendered: vi.fn(),
		} as never),
		Registration.instance(IPromptCardService, { rearm: vi.fn() } as never),
		Registration.instance(IHapticService, {
			tap: vi.fn(),
			confirm: vi.fn(),
			pulse: vi.fn(),
		} as never),
		Registration.instance(IFollowPlanStore, {
			plan: undefined,
			followLimit: undefined,
			ensureLoaded: vi.fn(async () => {}),
		} as never),
		Registration.instance(IOnboardingService, { finish: vi.fn() } as never),
		Registration.instance(ITicketJourneyStore, {} as never),
		Registration.instance(IRouter, createMockRouter()),
		Registration.instance(IPushService, {
			resolvePushState: vi.fn(async () => 'off' as const),
		} as never),
		Registration.instance(INode, document.createElement('div')),
		Registration.instance(IAnimationPreference, {
			reducedMotion: false,
		} as never),
	)
	const ea = container.get(IEventAggregator)
	// As at app start: what follows the first load of the User.
	followAccountLoad(container)
	const users = container.get(IUserStore)
	const follows = container.get(IFollowStore)

	return {
		auth,
		/** Settles once the app has tried to restore the stored session. */
		sessionRestored: () => container.get(IAuthService).ready,
		userRpc,
		followRpc,
		i18n: container.get(I18N),
		ea,
		users,
		follows,
		/** The guest's choices: two follows, one level, a home and a name. */
		async chooseAsGuest(): Promise<void> {
			await follows.follow(artist('a1'))
			await follows.follow(artist('a2'))
			await follows.setHype('a2', 'away')
			await users.saveHome('JP-13')
			await users.saveDisplayName('りん')
		},
		welcome: (): WelcomeRoute => container.invoke(WelcomeRoute),
		/** A sign-up or sign-in coming back from hosted login. */
		comeBackSignedIn: async () =>
			container.invoke(SignInCallbackRoute).canLoad({}, {} as RouteNode),
		/** A signed-in fan whose User is loaded, with the guest follows still here. */
		async loadAccount(): Promise<void> {
			followRpc.follow.mockRejectedValue(
				new ConnectError('down', Code.Unavailable),
			)
			await container.invoke(SignInCallbackRoute).canLoad({}, {} as RouteNode)
		},
		signOut(): void {
			auth.isAuthenticated = false
			auth.user = null
			ea.publish(new SignedOut('signed_out'))
		},
	}
}

describe('guest data', () => {
	beforeEach(() => {
		localStorage.clear()
		sessionStorage.clear()
	})

	afterEach(() => {
		vi.restoreAllMocks()
		localStorage.clear()
		sessionStorage.clear()
	})

	describe('what a guest does', () => {
		// @spec stories/merge-guest-data-on-signup "guest/follow appends a new artist"
		it('appends a new follow with its hype level and who set it', async () => {
			const app = createApp()

			await app.follows.follow(artist('a1'))

			expect(storedFollows()).toEqual([
				{ artist: artist('a1'), hype: 'nearby', hypeSetBy: 'default' },
			])
		})

		// @spec stories/merge-guest-data-on-signup "guest/follow is idempotent"
		it('leaves the list unchanged when the artist is followed again', async () => {
			const app = createApp()
			await app.follows.follow(artist('a1'))
			await app.follows.setHype('a1', 'away')
			const before = storedFollows()

			await app.follows.follow(artist('a1'))

			expect(storedFollows()).toEqual(before)
		})

		// @spec stories/merge-guest-data-on-signup "guest/unfollow removes an entry"
		it('removes the entry of an unfollowed artist', async () => {
			const app = createApp()
			await app.follows.follow(artist('a1'))
			await app.follows.follow(artist('a2'))

			await app.follows.unfollow('a1')

			expect(storedFollows().map((f) => f.artist.id)).toEqual(['a2'])
		})

		// @spec stories/merge-guest-data-on-signup "guest/setUserHome sets the home code"
		it('keeps the chosen home area code', async () => {
			const app = createApp()

			await app.users.saveHome('JP-13')

			expect(localStorage.getItem(HOME_KEY)).toBe('JP-13')
			expect(app.users.currentHome).toBe('JP-13')
			expect(app.userRpc.setHome).not.toHaveBeenCalled()
		})

		// @spec stories/merge-guest-data-on-signup "The table of guest data actions"
		it('changes the guest state as each action says, up to the sign-out that empties it', async () => {
			const app = createApp()

			await app.chooseAsGuest()
			await app.follows.follow(artist('a1'))
			await app.follows.unfollow('a1')

			expect(storedFollows().map((f) => f.artist.id)).toEqual(['a2'])
			expect(localStorage.getItem(HOME_KEY)).toBe('JP-13')
			expect(localStorage.getItem(NAME_KEY)).toBe('りん')
			await app.users.saveDisplayName(null)
			expect(localStorage.getItem(NAME_KEY)).toBeNull()
			await app.users.saveDisplayName('りん')

			await app.loadAccount()
			app.signOut()

			expect(localStorage.getItem(NAME_KEY)).toBeNull()
			expect(app.users.guestDisplayName).toBeNull()
			expect(storedFollows()).toEqual([])
			expect(app.follows.guestFollows).toEqual([])
			expect(app.users.guestHome).toBeNull()
			expect(localStorage.getItem(HOME_KEY)).toBeNull()
		})
	})

	describe('on Welcome', () => {
		async function guestOnWelcome() {
			const app = createApp()
			await app.chooseAsGuest()
			const chosen = {
				follows: storedFollows(),
				home: localStorage.getItem(HOME_KEY),
				name: localStorage.getItem(NAME_KEY),
			}
			expect(chosen.name).toBe('りん')
			expect(chosen.follows.map((f) => f.hype)).toEqual(['nearby', 'away'])
			const kept = () => ({
				follows: storedFollows(),
				home: localStorage.getItem(HOME_KEY),
				name: localStorage.getItem(NAME_KEY),
			})
			return { app, chosen, kept }
		}

		// @spec stories/merge-guest-data-on-signup "Get Started keeps the guest data"
		it('keeps the follows, hype levels, home area and name on [Get Started]', async () => {
			const { app, chosen, kept } = await guestOnWelcome()

			await app.welcome().handleGetStarted()

			expect(kept()).toEqual(chosen)
		})

		// @spec stories/merge-guest-data-on-signup "Log In on Welcome keeps the guest data for the merge"
		it('keeps the follows, hype levels, home area and name when hosted login opens', async () => {
			const { app, chosen, kept } = await guestOnWelcome()
			let atHostedLogin: unknown
			app.auth.signIn.mockImplementation(async () => {
				atHostedLogin = kept()
			})

			await app.welcome().handleLogin()

			expect(atHostedLogin).toEqual(chosen)
		})
	})

	describe('after a sign-up or sign-in', () => {
		// @spec stories/merge-guest-data-on-signup "Home and language migrate as Create-time inputs"
		// @spec stories/sign-up-or-sign-in "New fan signs up after choosing a home"
		it('creates the account with the guest home and language, and drops the guest home', async () => {
			const app = createApp()
			await app.chooseAsGuest()

			await app.comeBackSignedIn()

			const home = { countryCode: 'JP', level1: 'JP-13' }
			expect(app.userRpc.create).toHaveBeenCalledExactlyOnceWith(
				email,
				'ja',
				home,
				'りん',
			)
			expect(app.users.current?.home).toEqual(home)
			expect(localStorage.getItem(HOME_KEY)).toBeNull()
			expect(app.userRpc.setHome).not.toHaveBeenCalled()
			expect(app.userRpc.setPreferredLanguage).not.toHaveBeenCalled()
		})

		// @spec stories/merge-guest-data-on-signup "Follows migrate after a guest authenticates"
		it('moves the follows and chosen levels to an existing account too, past a failed one', async () => {
			const app = createApp()
			await app.chooseAsGuest()
			app.userRpc.get.mockResolvedValue({
				id: 'u1',
				email,
				preferredLanguage: 'ja',
			})
			app.followRpc.follow.mockImplementation(async (id: string) => {
				if (id === 'a1') throw new ConnectError('down', Code.Unavailable)
			})

			await app.comeBackSignedIn()

			await vi.waitFor(() =>
				expect(storedFollows().map((f) => f.artist.id)).toEqual(['a1']),
			)
			expect(app.followRpc.follow.mock.calls).toEqual([['a1'], ['a2']])
			expect(app.followRpc.setHype).toHaveBeenCalledExactlyOnceWith(
				'a2',
				'away',
			)
		})

		// @spec stories/merge-guest-data-on-signup "Cleanup after successful migration"
		// @spec stories/merge-guest-data-on-signup "All guest data cleared after a merge"
		// @spec components/infrastructure/fan/web/global/i18n "Resetting guest state does not change the rendered locale"
		it('leaves no follow, home area, name or shown hype snack, and keeps the language', async () => {
			const app = createApp()
			await app.chooseAsGuest()
			saveHypeSnackSeen('away')
			localStorage.setItem('language', 'ja')

			await app.comeBackSignedIn()

			await vi.waitFor(() => expect(storedFollows()).toEqual([]))
			expect(app.follows.guestFollows).toEqual([])
			expect(app.users.guestHome).toBeNull()
			expect(localStorage.getItem(HOME_KEY)).toBeNull()
			expect(app.users.guestDisplayName).toBeNull()
			expect(localStorage.getItem(NAME_KEY)).toBeNull()
			expect(loadHypeSnackSeen('away')).toBe(false)
			expect(localStorage.getItem('language')).toBe('ja')
			expect(app.users.currentLanguage).toBe('ja')
		})
	})

	describe('a returning fan', () => {
		const account = {
			id: 'u1',
			email,
			preferredLanguage: 'en',
			home: { countryCode: 'JP', level1: 'JP-13' },
		}

		// @spec stories/sign-up-or-sign-in "Returning fan signs in on a new device"
		it('uses the existing account, its language and its home on a new device', async () => {
			const app = createApp()
			app.userRpc.get.mockResolvedValue(account)
			// The device is set to Japanese and holds nothing of the fan's.
			expect(app.i18n.getLocale()).toBe('ja')
			const setLocale = vi.spyOn(app.i18n, 'setLocale')

			const next = await app.comeBackSignedIn()

			expect(next).toBe('/timetable')
			expect(app.userRpc.create).not.toHaveBeenCalled()
			expect(app.userRpc.setPreferredLanguage).not.toHaveBeenCalled()
			expect(app.users.current).toEqual(account)
			expect(setLocale).toHaveBeenCalledExactlyOnceWith('en')
			// What the Timetable and My Artists ask for a home area by.
			expect(app.users.needsHome).toBe(false)
		})

		// @spec stories/sign-up-or-sign-in "Sign out and back in"
		it("resolves the same account again and shows the fan's own follows", async () => {
			const app = createApp()
			app.userRpc.get.mockResolvedValue(account)
			app.followRpc.list.mockResolvedValue([
				{ artist: artist('a1'), hype: 'away' },
			] as never)
			await app.comeBackSignedIn()
			await app.follows.ensureLoaded()
			app.signOut()
			expect(app.users.current).toBeUndefined()
			expect(app.follows.followedArtists).toEqual([])

			await app.comeBackSignedIn()
			await app.follows.ensureLoaded()

			expect(app.userRpc.get).toHaveBeenCalledTimes(2)
			expect(app.userRpc.create).not.toHaveBeenCalled()
			expect(app.users.current).toEqual(account)
			expect(app.follows.followedArtists).toEqual([artist('a1')])
		})
	})

	describe('a sign-in over the lapsed session of another account', () => {
		/**
		 * The provider's side of an account switch: the device still stores
		 * account A's lapsed session, and hosted login comes back as account B.
		 */
		function loginAsAnotherAccount(): void {
			const manager = {
				getUser: vi.fn().mockResolvedValue({
					expired: true,
					profile: { sub: 'account-a' },
				}),
				signinCallback: vi.fn().mockResolvedValue({
					expired: false,
					profile: { sub: 'account-b', email },
				}),
				// The lapsed session cannot be renewed.
				signinSilent: vi.fn().mockResolvedValue(null),
				removeUser: vi.fn().mockResolvedValue(undefined),
				events: { addUserLoaded: vi.fn(), addUserUnloaded: vi.fn() },
			}
			// Invoked with `new`, so a function expression.
			vi.mocked(UserManager).mockImplementation(function () {
				return manager as never
			} as never)
		}

		// @spec stories/merge-guest-data-on-signup "Account switch over a lapsed session drops the guest data"
		it('removes the guest follows, home area and name, and sends none for the account', async () => {
			loginAsAnotherAccount()
			const app = createApp({ realAuthService: true })
			// As at app start: the router runs after the restore has settled.
			await app.sessionRestored()
			await app.chooseAsGuest()
			expect(storedFollows()).toHaveLength(2)
			expect(localStorage.getItem(HOME_KEY)).toBe('JP-13')

			await app.comeBackSignedIn()
			// The merge runs behind the callback: let it finish.
			await new Promise((done) => setTimeout(done))

			expect(storedFollows()).toEqual([])
			expect(app.follows.guestFollows).toEqual([])
			expect(localStorage.getItem(HOME_KEY)).toBeNull()
			expect(app.users.guestHome).toBeNull()
			expect(localStorage.getItem(NAME_KEY)).toBeNull()
			expect(app.userRpc.create).toHaveBeenCalledExactlyOnceWith(
				email,
				'ja',
				undefined,
				undefined,
			)
			expect(app.userRpc.setHome).not.toHaveBeenCalled()
			expect(app.followRpc.follow).not.toHaveBeenCalled()
			expect(app.followRpc.setHype).not.toHaveBeenCalled()
		})
	})

	describe('at sign-out', () => {
		// @spec stories/merge-guest-data-on-signup "Cleanup on sign-out"
		it('leaves no guest follow, home area or name on the device', async () => {
			const app = createApp()
			await app.chooseAsGuest()
			await app.loadAccount()
			expect(storedFollows()).toHaveLength(2)

			app.signOut()

			expect(storedFollows()).toEqual([])
			expect(localStorage.getItem(HOME_KEY)).toBeNull()
			expect(localStorage.getItem(NAME_KEY)).toBeNull()
		})

		// @spec stories/merge-guest-data-on-signup "Sign-out clears each store independently"
		it('lets each store clear itself, however often the event arrives', async () => {
			const app = createApp()
			await app.chooseAsGuest()
			await app.loadAccount()

			app.signOut()
			app.signOut()

			expect(app.follows.guestFollows).toEqual([])
			expect(app.follows.followedArtists).toEqual([])
			expect(app.users.guestHome).toBeNull()
			expect(app.users.current).toBeUndefined()
		})

		// @spec stories/merge-guest-data-on-signup "Sign-out evicts user-specific caches"
		it("shows the next visitor none of the account's follows", async () => {
			const app = createApp()
			app.auth.isAuthenticated = true
			app.auth.user = { profile: { email, sub: 'sub-1' } }
			app.followRpc.list.mockResolvedValue([
				{ artist: artist('a1'), hype: 'away' },
			] as never)
			await app.follows.listFollowed()
			expect(app.follows.followedArtists).toHaveLength(1)

			app.signOut()

			expect(app.follows.followedArtists).toEqual([])
			await app.follows.listFollowed()
			expect(app.follows.followedArtists).toEqual([])
		})
	})
})

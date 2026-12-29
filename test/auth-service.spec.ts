import { Code, ConnectError } from '@connectrpc/connect'
import { IEventAggregator, Registration } from 'aurelia'
import {
	type User,
	UserManager,
	type UserManager as UserManagerType,
} from 'oidc-client-ts'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
	RETURN_TO_KEY,
	RETURN_TO_TTL_MS,
	SessionRejectedError,
} from '../shared/services/auth-service'
import {
	AuthService,
	IAuthService,
	resolveAuthFlow,
	resolveAuthReturnTo,
	resolveAuthTrackEventId,
} from '../src/services/auth-service'
import { createFanAuthInterceptor } from '../src/services/connect-error-router'
import { AuthStarted } from '../src/services/events/auth-started'
import { createTestContainer } from './helpers/create-container'

const nowSec = () => Math.floor(Date.now() / 1000)

// Mock oidc-client-ts
vi.mock('oidc-client-ts')

interface MockUserManagerEvents {
	addUserLoaded: ReturnType<typeof vi.fn>
	addUserUnloaded: ReturnType<typeof vi.fn>
}

interface MockUserManager {
	signinRedirect: ReturnType<typeof vi.fn>
	signinCallback: ReturnType<typeof vi.fn>
	signinSilent: ReturnType<typeof vi.fn>
	signoutRedirect: ReturnType<typeof vi.fn>
	getUser: ReturnType<typeof vi.fn>
	removeUser: ReturnType<typeof vi.fn>
	events: MockUserManagerEvents
	metadataService: { getUserInfoEndpoint: ReturnType<typeof vi.fn> }
}

describe('AuthService', () => {
	let sut: IAuthService
	let userManagerMock: MockUserManager

	beforeEach(() => {
		userManagerMock = {
			signinRedirect: vi.fn(),
			signinCallback: vi.fn().mockResolvedValue({
				profile: { preferred_username: 'test-user' },
			}),
			signinSilent: vi.fn().mockResolvedValue(null),
			signoutRedirect: vi.fn(),
			getUser: vi.fn().mockResolvedValue(null),
			removeUser: vi.fn().mockResolvedValue(undefined),
			events: {
				addUserLoaded: vi.fn(),
				addUserUnloaded: vi.fn(),
			},
			metadataService: {
				getUserInfoEndpoint: vi
					.fn()
					.mockResolvedValue('https://auth.example.test/oidc/v1/userinfo'),
			},
		}
		// Vitest 4 invokes a mocked class's `mockImplementation` via `new`, so it
		// must be a constructable function expression (arrow functions throw
		// "is not a constructor"). Returning an object from a constructor yields
		// that object as the instance.
		vi.mocked(UserManager).mockImplementation(function () {
			return userManagerMock as unknown as UserManagerType
		} as unknown as typeof UserManager)

		const container = createTestContainer()
		container.register(AuthService)
		sut = container.get(IAuthService)
	})

	it('should initialize UserManager', () => {
		expect(UserManager).toHaveBeenCalled()
	})

	it('gives oidc-client-ts the Zitadel endpoints and reads the profile from the ID token only', () => {
		const settings = vi.mocked(UserManager).mock.lastCall?.[0]
		const issuer = String(settings?.authority).replace(/\/+$/, '')
		// No discovery document fetch, no userinfo round trip.
		expect(settings?.metadata).toMatchObject({
			issuer,
			authorization_endpoint: `${issuer}/oauth/v2/authorize`,
			token_endpoint: `${issuer}/oauth/v2/token`,
			end_session_endpoint: `${issuer}/oidc/v1/end_session`,
		})
		expect(settings?.loadUserInfo).toBe(false)
	})

	it('isAuthenticated should reflect user state via events', async () => {
		expect(sut.isAuthenticated).toBe(false)

		// Simulate user loaded via the addUserLoaded event callback
		const userLoadedCallback =
			userManagerMock.events.addUserLoaded.mock.calls[0][0]

		userLoadedCallback({ expired: false, profile: { preferred_username: 'u' } })
		expect(sut.isAuthenticated).toBe(true)

		// Simulate expired user loaded
		userLoadedCallback({ expired: true, profile: { preferred_username: 'u' } })
		expect(sut.isAuthenticated).toBe(false)
	})

	describe('emailVerified', () => {
		const signedIn = (emailVerified: boolean, sub = 'fan-1') => {
			const userLoadedCallback =
				userManagerMock.events.addUserLoaded.mock.calls[0][0]
			const user = {
				expired: false,
				access_token: 'access-token',
				expires_at: nowSec() + 1800,
				profile: { sub, email_verified: emailVerified },
			}
			userManagerMock.getUser.mockResolvedValue(user)
			userLoadedCallback(user)
		}

		afterEach(() => {
			vi.unstubAllGlobals()
		})

		it('starts from the ID token claim', () => {
			signedIn(false)
			expect(sut.emailVerified).toBe(false)
			signedIn(true, 'fan-2')
			expect(sut.emailVerified).toBe(true)
		})

		it('reads the current state from userinfo with the access token', async () => {
			// @spec components/infrastructure/fan/web/route/settings "Verified on another device"
			signedIn(false)
			const fetchMock = vi
				.fn()
				.mockResolvedValue(
					new Response(JSON.stringify({ sub: 'fan-1', email_verified: true })),
				)
			vi.stubGlobal('fetch', fetchMock)

			await sut.refreshEmailVerified()

			expect(fetchMock).toHaveBeenCalledWith(
				'https://auth.example.test/oidc/v1/userinfo',
				{ headers: { Authorization: 'Bearer access-token' } },
			)
			expect(sut.emailVerified).toBe(true)
			expect(userManagerMock.signinSilent).not.toHaveBeenCalled()
		})

		it('keeps the userinfo state when a refresh keeps the older ID token', async () => {
			signedIn(false)
			vi.stubGlobal(
				'fetch',
				vi
					.fn()
					.mockResolvedValue(
						new Response(JSON.stringify({ email_verified: true })),
					),
			)
			await sut.refreshEmailVerified()

			signedIn(false)

			expect(sut.emailVerified).toBe(true)
		})

		it.each([
			['the request fails', () => Promise.reject(new TypeError('offline'))],
			[
				'userinfo answers an error',
				() => Promise.resolve(new Response('', { status: 401 })),
			],
		])('keeps the last known state when %s', async (_, answer) => {
			// @spec components/infrastructure/fan/web/route/settings "State cannot be read"
			signedIn(true)
			vi.stubGlobal('fetch', vi.fn(answer))

			await sut.refreshEmailVerified()

			expect(sut.emailVerified).toBe(true)
		})

		it('reads nothing without a signed-in user', async () => {
			const fetchMock = vi.fn()
			vi.stubGlobal('fetch', fetchMock)

			await sut.refreshEmailVerified()

			expect(fetchMock).not.toHaveBeenCalled()
			expect(sut.emailVerified).toBe(false)
		})
	})

	it('should set isAuthenticated to false when user is unloaded', () => {
		// First load a user
		const userLoadedCallback =
			userManagerMock.events.addUserLoaded.mock.calls[0][0]
		userLoadedCallback({ expired: false, profile: { preferred_username: 'u' } })
		expect(sut.isAuthenticated).toBe(true)

		// Then unload
		const userUnloadedCallback =
			userManagerMock.events.addUserUnloaded.mock.calls[0][0]
		userUnloadedCallback()
		expect(sut.isAuthenticated).toBe(false)
	})

	it('ready resolves after initial getUser completes', async () => {
		await sut.ready
		expect(userManagerMock.getUser).toHaveBeenCalledOnce()
	})

	// Build a fresh AuthService after the getUser/signinSilent mocks have been
	// arranged, so the constructor's boot-time restore observes them.
	const buildSut = (): IAuthService => {
		const container = createTestContainer()
		container.register(AuthService)
		return container.get(IAuthService)
	}

	it('settles ready as signed out when the stored session cannot be read', async () => {
		userManagerMock.getUser.mockRejectedValue(new SyntaxError('bad JSON'))

		const freshSut = buildSut()
		await freshSut.ready

		expect(freshSut.isAuthenticated).toBe(false)
	})

	it('restores the session via signinSilent when the stored access token is expired', async () => {
		const renewedUser = {
			expired: false,
			profile: { preferred_username: 'renewed-user' },
		}
		userManagerMock.getUser.mockResolvedValue({
			expired: true,
			profile: { preferred_username: 'stale-user' },
		})
		userManagerMock.signinSilent.mockResolvedValue(renewedUser)

		const freshSut = buildSut()
		await freshSut.ready

		expect(userManagerMock.signinSilent).toHaveBeenCalledOnce()
		expect(freshSut.isAuthenticated).toBe(true)
		expect(freshSut.user?.profile.preferred_username).toBe('renewed-user')
	})

	it('ends unauthenticated when signinSilent fails for an expired token', async () => {
		userManagerMock.getUser.mockResolvedValue({
			expired: true,
			profile: { preferred_username: 'stale-user' },
		})
		userManagerMock.signinSilent.mockRejectedValue(new Error('refresh failed'))

		const freshSut = buildSut()
		await freshSut.ready

		expect(userManagerMock.signinSilent).toHaveBeenCalledOnce()
		expect(freshSut.isAuthenticated).toBe(false)
		expect(freshSut.user).toBeNull()
	})

	it('does not call signinSilent when the stored access token is still valid', async () => {
		userManagerMock.getUser.mockResolvedValue({
			expired: false,
			profile: { preferred_username: 'valid-user' },
		})

		const freshSut = buildSut()
		await freshSut.ready

		expect(userManagerMock.signinSilent).not.toHaveBeenCalled()
		expect(freshSut.isAuthenticated).toBe(true)
	})

	it('signIn calls signinRedirect without a sign-up flow marker', async () => {
		await sut.signIn()
		expect(userManagerMock.signinRedirect).toHaveBeenCalled()
		// The sign-in flow must NOT carry the sign-up flow marker, otherwise the
		// auth-callback would wrongly celebrate a returning sign-in.
		const arg = userManagerMock.signinRedirect.mock.calls[0]?.[0] ?? {}
		expect(arg.state).toBeUndefined()
	})

	it('signUp calls signinRedirect with prompt=create and the sign-up flow marker', async () => {
		await sut.signUp()
		expect(userManagerMock.signinRedirect).toHaveBeenCalledWith({
			prompt: 'create',
			state: { flow: 'signup' },
		})
	})

	it('signUp from a concert page carries its origin and return path in the OIDC state', async () => {
		await sut.signUp({ origin: 'concert-page', returnTo: '/concerts/ev-1' })
		expect(userManagerMock.signinRedirect).toHaveBeenCalledWith({
			prompt: 'create',
			state: {
				flow: 'signup',
				origin: 'concert-page',
				returnTo: '/concerts/ev-1',
			},
		})
	})

	it('signUp from the ticket sale notification button carries the event to track', async () => {
		await sut.signUp({
			returnTo: '/timetable?concert=ev-1',
			trackEventId: 'ev-1',
		})
		expect(userManagerMock.signinRedirect).toHaveBeenCalledWith({
			prompt: 'create',
			state: {
				flow: 'signup',
				returnTo: '/timetable?concert=ev-1',
				trackEventId: 'ev-1',
			},
		})
	})

	it('signUp drops a return path that leaves the app', async () => {
		await sut.signUp({ returnTo: 'https://evil.example.com' })
		expect(userManagerMock.signinRedirect).toHaveBeenCalledWith({
			prompt: 'create',
			state: { flow: 'signup' },
		})
	})

	// @spec stories/sign-up-or-sign-in "Sign-in from the landing page"
	it('publishes each start with its kind and source before the redirect', async () => {
		const publish = vi.fn()
		const container = createTestContainer(
			Registration.instance(IEventAggregator, { publish, subscribe: vi.fn() }),
		)
		container.register(AuthService)
		const s = container.get(IAuthService)

		await s.signUp({ source: 'timetable_prompt' })
		await s.signIn({ source: 'welcome' })

		expect(publish.mock.calls.map(([e]) => e)).toEqual([
			new AuthStarted('sign_up', 'timetable_prompt'),
			new AuthStarted('sign_in', 'welcome'),
		])
		// Published before leaving for hosted login.
		expect(publish.mock.invocationCallOrder[0]).toBeLessThan(
			userManagerMock.signinRedirect.mock.invocationCallOrder[0],
		)
	})

	it('signIn forwards uiLocales as ui_locales', async () => {
		await sut.signIn({ uiLocales: 'ja' })
		const arg = userManagerMock.signinRedirect.mock.calls[0]?.[0] ?? {}
		expect(arg.ui_locales).toBe('ja')
	})

	it('signIn sends no ui_locales when none is given', async () => {
		await sut.signIn()
		const arg = userManagerMock.signinRedirect.mock.calls[0]?.[0] ?? {}
		expect(arg).not.toHaveProperty('ui_locales')
	})

	it('signUp forwards uiLocales as ui_locales', async () => {
		await sut.signUp({ uiLocales: 'en' })
		expect(userManagerMock.signinRedirect).toHaveBeenCalledWith({
			prompt: 'create',
			state: { flow: 'signup' },
			ui_locales: 'en',
		})
	})

	it('signOut ends the session and returns to the Landing Page', async () => {
		// @spec components/infrastructure/fan/web/route/settings "Sign out action"
		// @spec stories/merge-guest-data-on-signup "Sign-out clears each store independently"
		const { s, publish } = await buildSutWithPublish()
		await s.signOut()
		// The stores clear on SignedOut, and the provider ends the session.
		expect(publish).toHaveBeenCalledTimes(1)
		expect(publish.mock.calls[0][0].constructor.name).toBe('SignedOut')
		expect(userManagerMock.signoutRedirect).toHaveBeenCalled()
		// The provider sends the browser back to the app root, which the route
		// table redirects to the Landing Page (test/app-shell.spec.ts,
		// "reflects the redirect target").
		const settings = vi.mocked(UserManager).mock.lastCall?.[0]
		expect(settings?.post_logout_redirect_uri).toBe(
			`${window.location.origin}/`,
		)
	})

	it('signOutLocally clears the stores and the stored session without the end-session redirect', async () => {
		// @spec components/infrastructure/fan/web/route/delete-account "Deletion succeeds"
		const { s, publish } = await buildSutWithPublish()
		await s.signOutLocally()
		expect(publish).toHaveBeenCalledTimes(1)
		expect(publish.mock.calls[0][0].constructor.name).toBe('SignedOut')
		expect(userManagerMock.removeUser).toHaveBeenCalled()
		// The identity is gone, so there is no provider session to end.
		expect(userManagerMock.signoutRedirect).not.toHaveBeenCalled()
	})

	it('handleCallback calls signinCallback, updates state, and returns the user', async () => {
		const result = await sut.handleCallback()
		expect(userManagerMock.signinCallback).toHaveBeenCalled()
		expect(sut.isAuthenticated).toBe(true)
		expect(sut.user?.profile.preferred_username).toBe('test-user')
		expect(result.profile.preferred_username).toBe('test-user')
	})

	it('handleCallback throws when signinCallback returns no user', async () => {
		userManagerMock.signinCallback.mockResolvedValue(null)

		await expect(sut.handleCallback()).rejects.toThrow(/no user/)
	})

	// Account switch (unify-ticket-sales design D15): a sign-in for another
	// account than the one stored on this device clears the previous account's
	// client state, the same way a sign-out does.
	const buildSutWithPublish = async () => {
		const publish = vi.fn()
		const container = createTestContainer(
			Registration.instance(IEventAggregator, {
				publish,
				subscribe: vi.fn(),
			}),
		)
		container.register(AuthService)
		const s = container.get(IAuthService)
		await s.ready
		return { s, publish }
	}

	it('handleCallback publishes SignedOut when the signed-in account differs from the stored one', async () => {
		const { s, publish } = await buildSutWithPublish()
		userManagerMock.getUser.mockResolvedValueOnce({
			expired: true,
			profile: { sub: 'account-a' },
		})
		userManagerMock.signinCallback.mockResolvedValueOnce({
			profile: { sub: 'account-b', preferred_username: 'b' },
		})

		await s.handleCallback()

		expect(publish).toHaveBeenCalledTimes(1)
		expect(publish.mock.calls[0][0].constructor.name).toBe('SignedOut')
	})

	it('handleCallback keeps the state when the same account signs in again', async () => {
		const { s, publish } = await buildSutWithPublish()
		userManagerMock.getUser.mockResolvedValueOnce({
			expired: true,
			profile: { sub: 'account-a' },
		})
		userManagerMock.signinCallback.mockResolvedValueOnce({
			profile: { sub: 'account-a', preferred_username: 'a' },
		})

		await s.handleCallback()

		expect(publish).not.toHaveBeenCalled()
	})

	it('handleCallback keeps the state on a first sign-in (no stored account)', async () => {
		const { s, publish } = await buildSutWithPublish()
		userManagerMock.signinCallback.mockResolvedValueOnce({
			profile: { sub: 'account-a', preferred_username: 'a' },
		})

		await s.handleCallback()

		expect(publish).not.toHaveBeenCalled()
	})

	// --- graceful-session-reauth additions ------------------------------------

	afterEach(() => {
		sessionStorage.clear()
	})

	/** Grab the visibilitychange handler THIS instance registered, so we can
	 *  invoke it in isolation without firing listeners other test instances left
	 *  on the shared jsdom document. */
	const buildSutWithResumeHandler = (): {
		s: IAuthService
		fire: () => void
	} => {
		const addSpy = vi.spyOn(document, 'addEventListener')
		const container = createTestContainer()
		container.register(AuthService)
		const s = container.get(IAuthService)
		const call = [...addSpy.mock.calls]
			.reverse()
			.find(([type]) => type === 'visibilitychange')
		const handler = call?.[1] as EventListener
		addSpy.mockRestore()
		return {
			s,
			fire: () => handler(new Event('visibilitychange')),
		}
	}

	const setVisible = (visible: boolean) => {
		Object.defineProperty(document, 'visibilityState', {
			value: visible ? 'visible' : 'hidden',
			configurable: true,
		})
	}

	// @spec stories/maintain-authenticated-session "Early 401 during the boot-time restore"
	it('lets an early Unauthenticated RPC join the boot-time refresh', async () => {
		let finishRenewal: (user: unknown) => void = () => {}
		userManagerMock.getUser.mockResolvedValue({
			expired: true,
			access_token: 'expired-token',
			expires_at: 0,
			profile: {},
		})
		userManagerMock.signinSilent.mockReturnValue(
			new Promise((resolve) => {
				finishRenewal = resolve
			}),
		)
		const freshSut = buildSut()
		await vi.waitFor(() =>
			expect(userManagerMock.signinSilent).toHaveBeenCalledTimes(1),
		)
		// The request then finds a token that looks valid by the device clock,
		// which the server refuses, while the restore is still in flight.
		userManagerMock.getUser.mockResolvedValue({
			expired: false,
			access_token: 'refused-token',
			expires_at: Math.floor(Date.now() / 1000) + 3600,
			profile: {},
		})
		const sent: (string | null)[] = []
		const next = vi.fn(async (req: { header: Headers }) => {
			sent.push(req.header.get('Authorization'))
			if (sent.length === 1) {
				throw new ConnectError('refused', Code.Unauthenticated)
			}
			return { message: 'ok' }
		})
		const renew = vi.spyOn(freshSut, 'renewSession')

		const response = createFanAuthInterceptor(freshSut)(next as never)({
			header: new Headers(),
			signal: new AbortController().signal,
			service: { typeName: 'TestService' },
			method: { name: 'TestMethod' },
		} as never)
		await vi.waitFor(() => expect(renew).toHaveBeenCalledOnce())
		expect(sent).toEqual(['Bearer refused-token'])
		finishRenewal({ access_token: 'renewed-token', profile: {} })

		await expect(response).resolves.toEqual({ message: 'ok' })
		expect(sent).toEqual(['Bearer refused-token', 'Bearer renewed-token'])
		expect(userManagerMock.signinSilent).toHaveBeenCalledTimes(1)
	})

	it('ensureFreshToken is single-flight: concurrent calls run one signinSilent', async () => {
		let resolveSignin: (u: unknown) => void = () => {}
		const deferred = new Promise((r) => {
			resolveSignin = r
		})
		userManagerMock.getUser.mockResolvedValue({ expired: false, profile: {} })
		const freshSut = buildSut()
		await freshSut.ready
		userManagerMock.signinSilent.mockReturnValue(deferred)

		const p1 = freshSut.ensureFreshToken()
		const p2 = freshSut.ensureFreshToken()
		await vi.waitFor(() =>
			expect(userManagerMock.signinSilent).toHaveBeenCalledTimes(1),
		)
		resolveSignin({ access_token: 'x' })
		const [u1, u2] = await Promise.all([p1, p2])
		expect(u1).toEqual({ access_token: 'x' })
		expect(u2).toEqual({ access_token: 'x' })
		expect(userManagerMock.signinSilent).toHaveBeenCalledTimes(1)
	})

	it('ensureFreshToken returns null (never throws) when signinSilent fails', async () => {
		userManagerMock.getUser.mockResolvedValue({ expired: false, profile: {} })
		const freshSut = buildSut()
		await freshSut.ready
		userManagerMock.signinSilent.mockRejectedValue(new Error('boom'))

		await expect(freshSut.ensureFreshToken()).resolves.toBeNull()
	})

	it('ensureFreshToken removes the stored session when the refresh token is rejected', async () => {
		userManagerMock.getUser.mockResolvedValue({ expired: false, profile: {} })
		const freshSut = buildSut()
		await freshSut.ready
		userManagerMock.signinSilent.mockRejectedValue(
			Object.assign(new Error('invalid_grant'), { error: 'invalid_grant' }),
		)

		await expect(freshSut.ensureFreshToken()).resolves.toBeNull()
		expect(userManagerMock.removeUser).toHaveBeenCalledTimes(1)
		expect(freshSut.isAuthenticated).toBe(false)
	})

	it('ensureFreshToken keeps the stored session when the refresh fails on the network', async () => {
		userManagerMock.getUser.mockResolvedValue({ expired: false, profile: {} })
		const freshSut = buildSut()
		await freshSut.ready
		userManagerMock.signinSilent.mockRejectedValue(
			new TypeError('Failed to fetch'),
		)

		await expect(freshSut.ensureFreshToken()).resolves.toBeNull()
		expect(userManagerMock.removeUser).not.toHaveBeenCalled()
	})

	it('resume refreshes a stale token on visibilitychange', async () => {
		userManagerMock.getUser.mockResolvedValue(null) // guest boot, no refresh
		const { s, fire } = buildSutWithResumeHandler()
		await s.ready
		// Authenticate with a token expiring within the skew window (~60s).
		const loaded = userManagerMock.events.addUserLoaded.mock.calls.at(-1)?.[0]
		const stale = { expired: false, expires_at: nowSec() + 5, profile: {} }
		loaded?.(stale)
		userManagerMock.getUser.mockResolvedValue(stale)
		userManagerMock.signinSilent.mockClear()

		setVisible(true)
		fire()

		await vi.waitFor(() =>
			expect(userManagerMock.signinSilent).toHaveBeenCalledTimes(1),
		)
	})

	describe('getAccessToken', () => {
		const session = (token: string, expiresIn: number) => ({
			access_token: token,
			expired: expiresIn <= 0,
			expires_at: nowSec() + expiresIn,
			profile: {},
		})

		/** A signed-in service whose stored token expires in `expiresIn` seconds. */
		const signedIn = async (expiresIn: number): Promise<IAuthService> => {
			userManagerMock.getUser.mockResolvedValue(session('held', 1800))
			const s = buildSut()
			await s.ready
			userManagerMock.getUser.mockResolvedValue(session('held', expiresIn))
			return s
		}

		it('gives a valid token without renewing it', async () => {
			const s = await signedIn(600)

			await expect(s.getAccessToken()).resolves.toBe('held')
			expect(userManagerMock.signinSilent).not.toHaveBeenCalled()
		})

		it('renews a token about to expire once, and every caller waits for it', async () => {
			const s = await signedIn(30)
			userManagerMock.signinSilent.mockResolvedValue(session('fresh', 1800))

			await expect(
				Promise.all([
					s.getAccessToken(),
					s.getAccessToken(),
					s.getAccessToken(),
				]),
			).resolves.toEqual(['fresh', 'fresh', 'fresh'])
			expect(userManagerMock.signinSilent).toHaveBeenCalledTimes(1)
		})

		it('gives the held token when the renewal fails', async () => {
			const s = await signedIn(-10)
			userManagerMock.signinSilent.mockRejectedValue(
				new TypeError('Failed to fetch'),
			)

			await expect(s.getAccessToken()).resolves.toBe('held')
		})

		it('does not renew again after the refresh token was rejected', async () => {
			// @spec stories/maintain-authenticated-session "Refresh token rejected before a request"
			const s = await signedIn(-10)
			userManagerMock.removeUser.mockImplementation(async () => {
				userManagerMock.getUser.mockResolvedValue(null)
			})
			userManagerMock.signinSilent.mockRejectedValue(
				Object.assign(new Error('invalid_grant'), { error: 'invalid_grant' }),
			)
			await expect(s.getAccessToken()).rejects.toThrow(SessionRejectedError)
			expect(s.user).toBeNull()

			// The next request learns it too, until the forced re-auth begins.
			await expect(s.getAccessToken()).rejects.toThrow(SessionRejectedError)
			await s.prepareForcedReauth()
			await expect(s.getAccessToken()).resolves.toBeNull()
			expect(userManagerMock.signinSilent).toHaveBeenCalledTimes(1)
		})

		it('leaves a guest when the session is rejected at boot', async () => {
			// @spec stories/maintain-authenticated-session "Boot with expired access token"
			userManagerMock.getUser.mockResolvedValue(session('held', -10))
			userManagerMock.removeUser.mockImplementation(async () => {
				userManagerMock.getUser.mockResolvedValue(null)
			})
			userManagerMock.signinSilent.mockRejectedValue(
				Object.assign(new Error('invalid_grant'), { error: 'invalid_grant' }),
			)
			const s = buildSut()
			await s.ready

			await expect(s.getAccessToken()).resolves.toBeNull()
		})

		it('removes a rejected session before a waiting tab reads it', async () => {
			const s = await signedIn(-10)
			let stored = true
			userManagerMock.removeUser.mockImplementation(async () => {
				await new Promise((done) => setTimeout(done))
				stored = false
			})
			userManagerMock.signinSilent.mockRejectedValue(
				Object.assign(new Error('invalid_grant'), { error: 'invalid_grant' }),
			)
			const renewal = s.ensureFreshToken()
			const waitingTab = navigator.locks.request(
				'auth-refresh',
				async () => stored,
			)

			await expect(waitingTab).resolves.toBe(false)
			await renewal
		})

		it('renews once more and retries a request sent after the connection cut off its renewal', async () => {
			// @spec stories/maintain-authenticated-session "Refresh before a request cut off by the connection"
			const s = await signedIn(-10)
			userManagerMock.signinSilent
				.mockRejectedValueOnce(new TypeError('Failed to fetch'))
				.mockResolvedValue(session('fresh', 1800))
			const sent: (string | null)[] = []
			const next = vi.fn(async (req: { header: Headers }) => {
				sent.push(req.header.get('Authorization'))
				if (sent.length === 1)
					throw new ConnectError('exp', Code.Unauthenticated)
				return { message: 'ok' }
			})

			await expect(
				createFanAuthInterceptor(s)(next as any)({
					header: new Headers(),
					signal: new AbortController().signal,
				} as any),
			).resolves.toEqual({ message: 'ok' })

			expect(sent).toEqual(['Bearer held', 'Bearer fresh'])
			expect(userManagerMock.signinSilent).toHaveBeenCalledTimes(2)
		})

		it('gives no token without a stored session, or when it cannot be read', async () => {
			userManagerMock.getUser.mockResolvedValue(null)
			const s = buildSut()
			await s.ready
			await expect(s.getAccessToken()).resolves.toBeNull()

			userManagerMock.getUser.mockRejectedValue(new Error('corrupt'))
			await expect(s.getAccessToken()).resolves.toBeNull()
			expect(userManagerMock.signinSilent).not.toHaveBeenCalled()
		})

		it('renews a token of another tab that the server refused', async () => {
			const s = await signedIn(1800)
			userManagerMock.getUser.mockResolvedValue(session('theirs', 1800))
			userManagerMock.signinSilent.mockResolvedValue(session('fresh', 1800))

			await expect(s.getAccessToken()).resolves.toBe('theirs')
			expect(s.user?.access_token).toBe('theirs')
			await expect(s.ensureFreshToken()).resolves.toMatchObject({
				access_token: 'fresh',
			})
		})

		it('takes the session another tab renewed instead of using its refresh token again', async () => {
			const s = await signedIn(30)
			// The other tab holds the lock and stores the new session.
			let release = () => {}
			const otherTab = navigator.locks.request(
				'auth-refresh',
				() =>
					new Promise<void>((done) => {
						release = done
					}),
			)
			const token = s.getAccessToken()
			await vi.waitFor(() =>
				expect(userManagerMock.getUser.mock.calls.length).toBeGreaterThan(1),
			)
			expect(userManagerMock.signinSilent).not.toHaveBeenCalled()
			userManagerMock.getUser.mockResolvedValue(session('theirs', 1800))
			release()
			await otherTab

			await expect(token).resolves.toBe('theirs')
			expect(s.user?.access_token).toBe('theirs')
			expect(userManagerMock.signinSilent).not.toHaveBeenCalled()
		})
	})

	it('resume does NOT refresh a still-fresh token', async () => {
		userManagerMock.getUser.mockResolvedValue(null)
		const { s, fire } = buildSutWithResumeHandler()
		await s.ready
		const loaded = userManagerMock.events.addUserLoaded.mock.calls.at(-1)?.[0]
		loaded?.({ expired: false, expires_at: nowSec() + 600, profile: {} })
		userManagerMock.signinSilent.mockClear()

		setVisible(true)
		fire()
		await Promise.resolve()
		await Promise.resolve()

		expect(userManagerMock.signinSilent).not.toHaveBeenCalled()
	})

	it('resume is a no-op when the tab is hidden', async () => {
		userManagerMock.getUser.mockResolvedValue(null)
		const { s, fire } = buildSutWithResumeHandler()
		await s.ready
		const loaded = userManagerMock.events.addUserLoaded.mock.calls.at(-1)?.[0]
		loaded?.({ expired: false, expires_at: nowSec() + 5, profile: {} })
		userManagerMock.signinSilent.mockClear()

		setVisible(false)
		fire()
		await Promise.resolve()

		expect(userManagerMock.signinSilent).not.toHaveBeenCalled()
	})

	it('prepareForcedReauth publishes SignedOut, clears the user, and stores return-to', async () => {
		const publish = vi.fn()
		const container = createTestContainer(
			Registration.instance(IEventAggregator, {
				publish,
				subscribe: vi.fn(),
			}),
		)
		container.register(AuthService)
		const s = container.get(IAuthService)
		await s.ready

		await s.prepareForcedReauth('/organizers?x=1')

		expect(publish).toHaveBeenCalledTimes(1)
		expect(publish.mock.calls[0][0].constructor.name).toBe('SignedOut')
		expect(userManagerMock.removeUser).toHaveBeenCalledTimes(1)
		expect(JSON.parse(sessionStorage.getItem(RETURN_TO_KEY) ?? '{}').loc).toBe(
			'/organizers?x=1',
		)
	})

	it('takeReturnTo returns and clears the stored location, then null', async () => {
		await sut.prepareForcedReauth('/approval-queue')
		expect(sut.takeReturnTo()).toBe('/approval-queue')
		// One-shot: a second read is null.
		expect(sut.takeReturnTo()).toBeNull()
	})

	it('takeReturnTo ignores a stale return-to past its TTL', async () => {
		vi.useFakeTimers()
		try {
			await sut.prepareForcedReauth('/approval-queue')
			// Advance past the 10-minute TTL: an abandoned re-auth must not hijack a
			// later, unrelated sign-in in the same tab session.
			vi.advanceTimersByTime(RETURN_TO_TTL_MS + 60_000)
			expect(sut.takeReturnTo()).toBeNull()
			// The stale entry is still cleared, so it cannot linger.
			expect(sessionStorage.getItem(RETURN_TO_KEY)).toBeNull()
		} finally {
			vi.useRealTimers()
		}
	})

	it('prepareForcedReauth is single-shot: only the first call initiates cleanup', async () => {
		const publish = vi.fn()
		const container = createTestContainer(
			Registration.instance(IEventAggregator, {
				publish,
				subscribe: vi.fn(),
			}),
		)
		container.register(AuthService)
		const s = container.get(IAuthService)
		await s.ready

		const first = await s.prepareForcedReauth('/a')
		const second = await s.prepareForcedReauth('/b')

		expect(first).toBe(true)
		expect(second).toBe(false)
		// Only the first published SignedOut and removed the user.
		expect(publish).toHaveBeenCalledTimes(1)
		expect(userManagerMock.removeUser).toHaveBeenCalledTimes(1)
		// The second call did not overwrite the first's return-to.
		expect(JSON.parse(sessionStorage.getItem(RETURN_TO_KEY) ?? '{}').loc).toBe(
			'/a',
		)
	})

	it('releaseForcedReauthLatch re-arms prepareForcedReauth after a failed hand-off', async () => {
		const container = createTestContainer(
			Registration.instance(IEventAggregator, {
				publish: vi.fn(),
				subscribe: vi.fn(),
			}),
		)
		container.register(AuthService)
		const s = container.get(IAuthService)
		await s.ready

		expect(await s.prepareForcedReauth('/a')).toBe(true)
		// Latch is set — a concurrent 401 is deduped.
		expect(await s.prepareForcedReauth('/b')).toBe(false)
		// The terminal redirect failed; releasing the latch lets a later 401 retry.
		s.releaseForcedReauthLatch()
		expect(await s.prepareForcedReauth('/c')).toBe(true)
	})

	it('resume does NOT refresh while on the /auth/callback route', async () => {
		window.history.pushState({}, '', '/auth/callback?code=x')
		userManagerMock.getUser.mockResolvedValue(null)
		const { s, fire } = buildSutWithResumeHandler()
		await s.ready
		const loaded = userManagerMock.events.addUserLoaded.mock.calls.at(-1)?.[0]
		loaded?.({ expired: false, expires_at: nowSec() + 5, profile: {} })
		userManagerMock.signinSilent.mockClear()

		setVisible(true)
		fire()
		await Promise.resolve()
		await Promise.resolve()

		expect(userManagerMock.signinSilent).not.toHaveBeenCalled()
		window.history.pushState({}, '', '/')
	})
})

describe('resolveAuthFlow', () => {
	it("returns 'signup' when the sign-up marker round-tripped through state", () => {
		const user = { state: { flow: 'signup' } } as unknown as User
		expect(resolveAuthFlow(user)).toBe('signup')
	})

	it('returns undefined for a sign-in (no state)', () => {
		const user = { state: undefined } as unknown as User
		expect(resolveAuthFlow(user)).toBeUndefined()
	})

	it('returns undefined when state carries no flow marker', () => {
		const user = { state: { other: true } } as unknown as User
		expect(resolveAuthFlow(user)).toBeUndefined()
	})
})

describe('resolveAuthReturnTo', () => {
	it('returns an in-app path carried in the state', () => {
		const user = { state: { returnTo: '/concerts/ev-1' } } as unknown as User
		expect(resolveAuthReturnTo(user)).toBe('/concerts/ev-1')
	})

	it.each(['//evil.example.com', 'https://evil.example.com', '/\\evil', ''])(
		'rejects %s',
		(returnTo) => {
			const user = { state: { returnTo } } as unknown as User
			expect(resolveAuthReturnTo(user)).toBeUndefined()
		},
	)
})

describe('resolveAuthTrackEventId', () => {
	it('returns the event a guest asked to track', () => {
		const user = { state: { trackEventId: 'ev-1' } } as unknown as User
		expect(resolveAuthTrackEventId(user)).toBe('ev-1')
	})

	it.each([undefined, '', 42])('ignores %s', (trackEventId) => {
		const user = { state: { trackEventId } } as unknown as User
		expect(resolveAuthTrackEventId(user)).toBeUndefined()
	})
})

import { DI, IEventAggregator, ILogger, resolve } from 'aurelia'
import {
	type User,
	UserManager,
	type UserManagerSettings,
	WebStorageStateStore,
} from 'oidc-client-ts'

import { type AppConfig, IAppConfig } from '../config/app-config'
import { AuthStarted } from './events/auth-started'
import { type SessionEndReason, SignedOut } from './events/signed-out'

/**
 * The descriptions with which Zitadel refuses a refresh token for good: it was
 * used, revoked or has expired, or its account or organization is not active.
 */
const REFUSED_FOR_GOOD: readonly unknown[] = [
	'Errors.OIDCSession.RefreshTokenInvalid',
	'Errors.User.RefreshToken.Invalid',
	'Errors.User.NotActive',
]

/**
 * True when the token endpoint refused the refresh token itself, so that no
 * later renewal can succeed. Read from the fields of oidc-client-ts
 * `ErrorResponse`.
 *
 * RFC 6749 §5.2 names this `invalid_grant`. Zitadel answers `invalid_request`
 * instead (`oidcError` in its `internal/api/oidc/error.go`), as it does for
 * every error below 500: a rate limit or a failed read of its own among them,
 * which must not end the session. There the description tells them apart.
 */
function isRefreshTokenRefused(err: unknown): boolean {
	if (typeof err !== 'object' || err === null) return false
	const { error, error_description } = err as {
		error?: unknown
		error_description?: unknown
	}
	return (
		error === 'invalid_grant' ||
		(error === 'invalid_request' &&
			REFUSED_FOR_GOOD.includes(error_description))
	)
}

/**
 * The scope naming the organization whose login policy applies: by id when the
 * config pins one, otherwise by primary domain (the organizer console's
 * short-name entry), otherwise none.
 */
export function orgScope(config: AppConfig): string {
	if (config.zitadelOrgId)
		return `urn:zitadel:iam:org:id:${config.zitadelOrgId}`
	if (config.zitadelOrgPrimaryDomain) {
		return `urn:zitadel:iam:org:domain:primary:${config.zitadelOrgPrimaryDomain}`
	}
	return ''
}

/**
 * Zitadel's OIDC endpoints, which sit at fixed paths under the issuer (its
 * `/.well-known/openid-configuration` lists the same URLs). Given up front,
 * oidc-client-ts skips fetching that document, which Zitadel serves with
 * `Cache-Control: no-store`: one round trip saved on every sign-in redirect,
 * sign-in callback and token refresh. The JWKS is not used by the client.
 */
export function zitadelMetadata(
	issuer: string,
): UserManagerSettings['metadata'] {
	const base = issuer.replace(/\/+$/, '')
	return {
		issuer: base,
		authorization_endpoint: `${base}/oauth/v2/authorize`,
		token_endpoint: `${base}/oauth/v2/token`,
		userinfo_endpoint: `${base}/oidc/v1/userinfo`,
		end_session_endpoint: `${base}/oidc/v1/end_session`,
		revocation_endpoint: `${base}/oauth/v2/revoke`,
		jwks_uri: `${base}/oauth/v2/keys`,
	}
}

function createSettings(config: AppConfig): UserManagerSettings {
	return {
		authority: config.zitadelIssuer,
		metadata: zitadelMetadata(config.zitadelIssuer),
		client_id: config.zitadelClientId,
		redirect_uri: `${window.location.origin}/auth/callback`,
		post_logout_redirect_uri: `${window.location.origin}/`,
		response_type: 'code',
		scope: [
			'openid profile email offline_access',
			// Include org scope so Zitadel applies the Org-level login policy (passkey only)
			orgScope(config),
		]
			.filter(Boolean)
			.join(' '),
		// PKCE is standard/default for 'code' flow in newer oidc-client-ts versions.
		// The profile comes from the ID token alone: every Zitadel app of this
		// project sets `idTokenUserinfoAssertion` and `idTokenRoleAssertion`
		// (cloud-provisioning `src/zitadel/components`), so the claims the apps
		// read (email, name, preferred_username, project roles) are in it.
		// Calling userinfo cost a CORS preflight and a GET on every sign-in.
		loadUserInfo: false,
		// The claims oidc-client-ts drops from the profile by default, without
		// `auth_time`: the fan app sends another email address without a new
		// sign-in while this one is within 5 minutes.
		filterProtocolClaims: [
			'nbf',
			'jti',
			'nonce',
			'acr',
			'amr',
			'azp',
			'at_hash',
		],
		// Use localStorage instead of sessionStorage for better compatibility with Playwright storageState
		userStore: new WebStorageStateStore({ store: window.localStorage }),
		// Disable session monitor in all environments: the self-hosted Zitadel
		// serves check_session_iframe with frame-ancestors 'none', so the hidden
		// iframe cannot load and oidc-client-ts fires spurious userUnloaded events
		// (~10s) that re-bootstrap the entire Aurelia app. Session-change detection
		// degrades to next-token-refresh detection (<=30m), the standard posture
		// for SPAs against a Zitadel that blocks iframe embedding.
		monitorSession: false,
		// Zitadel enforces refresh token rotation — each use invalidates the old token
		// and issues a new one. The background timer races with a SW-triggered page
		// reload: both the old and new page call signinSilent() with the same refresh
		// token, and Zitadel rejects the second with RefreshTokenInvalid. Disable the
		// timer; a token is renewed when it is needed: at boot, on return to the
		// foreground and before a request (getAccessToken).
		automaticSilentRenew: false,
	}
}

/**
 * Application-defined state round-tripped through the OIDC authorization
 * request via `signinRedirect({ state })`. oidc-client-ts persists it (keyed by
 * the OIDC state id) and returns it intact on the resolved `User.state`, which
 * tells the auth-callback what the start asked for.
 */
export interface AuthFlowState {
	/**
	 * In-app path to show after the callback. Carried in the OIDC state rather
	 * than sessionStorage so it survives a sign-up that outlasts the
	 * return-to TTL (e.g. waiting for an email verification code).
	 */
	returnTo?: string
	/**
	 * Event to track once the account exists: a guest pressed the ticket sale
	 * notification button on its detail sheet. Lives only for this one
	 * authorization request, so an abandoned sign-up tracks nothing later.
	 */
	trackEventId?: string
}

/** Options of {@link AuthService.signUp}. */
export interface SignUpOptions {
	/** In-app path (starting with a single `/`) to return to after sign-up. */
	returnTo?: string
	/** See {@link AuthFlowState.trackEventId}. */
	trackEventId?: string
	/** Language the hosted login should show; see {@link SignInOptions.uiLocales}. */
	uiLocales?: string
	/** Where the start came from; see {@link SignInOptions.source}. */
	source?: string
}

/** Options of {@link AuthService.signIn}. */
export interface SignInOptions {
	loginHint?: string
	forceLogin?: boolean
	/**
	 * In-app path (starting with a single `/`) to show after the callback,
	 * carried in the OIDC state. Read it back with {@link resolveAuthReturnTo}.
	 */
	returnTo?: string
	/**
	 * Language the hosted login should show (OIDC `ui_locales`), i.e. the
	 * language the calling app is showing. Each app resolves it itself: the
	 * admin app has no i18n and sends none, so the hosted login falls back to
	 * the browser language.
	 */
	uiLocales?: string
	/**
	 * The screen or control the start came from, published with
	 * {@link AuthStarted} for the fan app's usage analytics.
	 */
	source?: string
}

/** Read the event to track after sign-up off a resolved OIDC user, if any. */
export function resolveAuthTrackEventId(user: User): string | undefined {
	const id = (user.state as AuthFlowState | undefined)?.trackEventId
	return typeof id === 'string' && id !== '' ? id : undefined
}

/**
 * Read the return path carried in the OIDC state, accepting only an in-app
 * path so a tampered state can never redirect off the app.
 */
export function resolveAuthReturnTo(user: User): string | undefined {
	const loc = (user.state as AuthFlowState | undefined)?.returnTo
	return isInAppPath(loc) ? loc : undefined
}

/** True for a same-origin path: one leading `/`, not `//` or a backslash. */
export function isInAppPath(loc: unknown): loc is string {
	return (
		typeof loc === 'string' &&
		loc.startsWith('/') &&
		!loc.startsWith('//') &&
		!loc.includes('\\')
	)
}

/** True when the user's access token is already expired or expires within the
 *  skew window — i.e. it should be refreshed before the next request. */
function isExpiringWithinSkew(user: User): boolean {
	if (user.expires_at == null) return user.expired === true
	const nowSec = Math.floor(Date.now() / 1000)
	return user.expires_at - nowSec <= EXPIRY_SKEW_SEC
}

/** The provider rejected the refresh token: the session cannot be renewed. */
export class SessionRejectedError extends Error {
	constructor(options?: ErrorOptions) {
		super('The session can no longer be renewed', options)
		this.name = 'SessionRejectedError'
	}
}

export const IAuthService = DI.createInterface<IAuthService>(
	'IAuthService',
	(x) => x.singleton(AuthService),
)

export interface IAuthService extends AuthService {}

/** Refresh the token when it expires within this many seconds (skew window). */
const EXPIRY_SKEW_SEC = 60

/** The Web Lock a tab holds while it renews the session. */
const REFRESH_LOCK = 'auth-refresh'
/** sessionStorage key holding the in-app location to return to after an
 *  involuntary re-authentication. Value is JSON `{ loc, exp }`. Exported so
 *  tests assert against a single source of truth rather than a copied string. */
export const RETURN_TO_KEY = 'auth.returnTo'
/** A stored return-to older than this is treated as stale and ignored. It was
 *  most likely left by a re-auth the user abandoned; without a bound it would
 *  survive in sessionStorage for the whole tab session and hijack a later,
 *  unrelated voluntary sign-in — sending the user to a page they didn't ask for. */
export const RETURN_TO_TTL_MS = 10 * 60 * 1000

/** How long the end of a session waits for the work of its subscribers. */
const END_WAIT_MS = 3_000

export class AuthService {
	private userManager: UserManager
	private readonly logger = resolve(ILogger).scopeTo('AuthService')
	private readonly ea = resolve(IEventAggregator)
	private readyResolve?: () => void
	public readonly ready: Promise<void>
	/** True while the app restores the stored session at boot, until `ready`. */
	public restoring = true
	/** The rejection that ended the session, until the forced re-auth or a new
	 *  session: a renewal can run with no request waiting (resume), and the next
	 *  request has to learn that it is not a guest's. */
	private rejection: SessionRejectedError | null = null
	/** Single in-flight refresh shared by boot restore, the resume hook, and the
	 *  reactive interceptors, so at most one `signinSilent()` runs at a time —
	 *  the antidote to Zitadel's refresh-token rotation race. */
	private refreshInFlight: Promise<User | null> | null = null
	/** Latch so concurrent unrecoverable 401s trigger the forced re-auth cleanup
	 *  and redirect exactly once (a double `signinRedirect()` would race PKCE
	 *  state). Reset naturally by the full-page redirect that unloads the app. */
	private reauthInFlight = false
	/** The end of the session under way; every caller shares it. */
	private ending: Promise<void> | null = null
	/** True once a sign-in completed in this page load. */
	public signedInThisLoad = false
	/** Where oidc-client-ts keeps the session (`WebStorageStateStore`). */
	private readonly sessionKey: string

	constructor() {
		this.logger.debug('Initializing AuthService')
		const settings = createSettings(resolve(IAppConfig))
		this.sessionKey = `oidc.user:${settings.authority}:${settings.client_id}`
		this.userManager = new UserManager(settings)

		// Create a promise that resolves when initial auth state is loaded
		this.ready = new Promise((resolve) => {
			this.readyResolve = resolve
		})

		this.userManager.events.addUserLoaded((user) => this.updateState(user))
		this.userManager.events.addUserUnloaded(() => this.updateState(null))
		this.restoreSession()
			.catch((err: unknown) => {
				// An unreadable stored session (corrupt JSON, a storage that
				// throws) leaves the visitor signed out; `ready` must still
				// settle, or every route that waits for it never loads.
				this.logger.warn('Could not restore the session', { error: err })
				return null
			})
			.then((user) => {
				this.updateState(user)
				this.restoring = false
				// Resolve the ready promise only after the boot-time renewal
				// attempt (if any) has settled, so route guards observe a stable
				// auth state.
				this.readyResolve?.()
			})

		// Resume-time refresh: the background renewal timer is disabled, so a token
		// that goes cold while the tab is idle would make the first foreground RPC
		// wait for a renewal. Start it when the tab returns to the foreground,
		// before the user's next action; a request sent meanwhile joins it.
		if (typeof document !== 'undefined') {
			document.addEventListener('visibilitychange', this.onVisibilityChange)
		}
	}

	private readonly onVisibilityChange = (): void => {
		if (document.visibilityState !== 'visible') return
		void this.refreshOnResumeIfStale()
	}

	/** On foreground resume, refresh once if an authenticated user's token is
	 *  expired or within the skew window. No-op for guests or fresh tokens. */
	private async refreshOnResumeIfStale(): Promise<void> {
		// Never refresh while the OIDC callback is exchanging the auth code: at
		// that point `this.user` is not yet set, so we would fall back to the
		// still-stored expired user and fire `signinSilent()` with the OLD refresh
		// token, racing (and rotating out) the token the callback is establishing.
		if (
			typeof window !== 'undefined' &&
			window.location.pathname.startsWith('/auth/callback')
		) {
			return
		}
		const user = this.user ?? (await this.userManager.getUser())
		if (!user || !isExpiringWithinSkew(user)) return
		this.logger.info('Resume: token stale, refreshing before next RPC')
		await this.ensureFreshToken()
	}

	/**
	 * The account of the session stored now, which another tab may have changed,
	 * read in one synchronous step; null without one.
	 */
	public storedSub(): string | null {
		try {
			return subjectOf(localStorage.getItem(this.sessionKey))
		} catch {
			return null
		}
	}

	/**
	 * End the session: publish {@link SignedOut}, wait (at most 3 seconds) for
	 * what has to happen while it is still stored, and remove it. At an account
	 * switch, and when another session has been stored meanwhile, the stored
	 * session is someone else's and stays.
	 */
	private endSession(reason: SessionEndReason): Promise<void> {
		this.ending ??= this.runEndSession(reason).finally(() => {
			this.ending = null
		})
		return this.ending
	}

	private async runEndSession(reason: SessionEndReason): Promise<void> {
		const ended = this.storedSub()
		const message = new SignedOut(reason)
		this.ea.publish(message)
		let timer: ReturnType<typeof setTimeout> | undefined
		await Promise.race([
			message.settled(),
			new Promise<void>((done) => {
				timer = setTimeout(done, END_WAIT_MS)
			}),
		])
		clearTimeout(timer)
		if (reason === 'account_switch' || this.storedSub() !== ended) return
		await this.userManager.removeUser().catch((err: unknown) => {
			this.logger.warn('Removing the stored session failed', { error: err })
		})
	}

	/**
	 * Follow the sessions that other tabs end or start: an end there is an end
	 * here too, and on any change of account the app is loaded again, as a guest
	 * or as the account now stored. A renewal keeps the account and changes
	 * nothing.
	 */
	public followOtherTabs(reload: () => void): void {
		window.addEventListener('storage', (event: StorageEvent) => {
			if (event.key !== this.sessionKey && event.key !== null) return
			const before =
				event.key === null
					? (this.user?.profile.sub ?? null)
					: subjectOf(event.oldValue)
			const after = this.storedSub()
			if (before === after) return
			if (before === null) {
				reload()
				return
			}
			const message = new SignedOut('elsewhere', after !== null)
			this.ea.publish(message)
			this.updateState(null)
			void message.settled().then(reload)
		})
	}

	/**
	 * The access token to send with a request, or `null` when no session is
	 * stored. Every request takes its token from here. A token that is expired or
	 * about to expire is renewed first, and the caller waits for the new one.
	 *
	 * When the connection cuts the renewal off, the old token is returned: the
	 * request then fails as the connection or the server decides, and the caller
	 * handles it like any other refused token.
	 *
	 * @throws {SessionRejectedError} The provider rejected the refresh token, so
	 *   the session is over and has been removed.
	 */
	public async getAccessToken(): Promise<string | null> {
		let user: User | null
		try {
			user = await this.userManager.getUser()
		} catch (err) {
			this.logger.error('Could not read the stored session', { error: err })
			return null
		}
		if (!user?.access_token) {
			if (this.rejection) throw this.rejection
			return null
		}
		if (!isExpiringWithinSkew(user)) {
			// Another tab may have renewed the session: keep the one in use, so that
			// a refusal of this token renews it (renewOnce).
			if (user.access_token !== this.user?.access_token) this.updateState(user)
			return user.access_token
		}
		try {
			return (await this.renewSession())?.access_token ?? null
		} catch (err) {
			if (err instanceof SessionRejectedError) throw err
			return user.access_token
		}
	}

	/**
	 * Single-flight silent refresh. Concurrent callers (boot restore, resume
	 * hook, requests) share ONE renewal and all observe its result. Returns the
	 * refreshed user, or `null` if the refresh failed (e.g. the refresh token
	 * itself is expired/invalid) or no session is stored. Never throws.
	 *
	 * When the provider rejects the refresh token itself (it
	 * was revoked, expired, or already used — Zitadel rotates it on every use,
	 * so a refresh cut off by a reload leaves the stored one spent), the stored
	 * session is removed. Kept, it would be retried, and fail, on every start
	 * (two round trips before the app knows it is signed out). A network error
	 * keeps the session, so an offline start still has the stored tickets.
	 */
	public async ensureFreshToken(): Promise<User | null> {
		return this.renewSession().catch(() => null)
	}

	/**
	 * The renewal under way, or a new one; every caller shares its outcome, which
	 * is `null` when no session is stored. {@link ensureFreshToken} for a caller
	 * that has to tell why a renewal failed.
	 *
	 * @throws {SessionRejectedError} The provider rejected the refresh token, so
	 *   the session is over and has been removed. Any other error is one of the
	 *   connection, and the session is kept.
	 */
	public renewSession(): Promise<User | null> {
		this.refreshInFlight ??= this.renewOnce()
			.catch((err: unknown) => {
				this.logger.info('Silent refresh failed', err)
				throw err
			})
			.finally(() => {
				this.refreshInFlight = null
			})
		return this.refreshInFlight
	}

	/**
	 * Renew the session, one tab at a time. The tabs of the app share the stored
	 * session, and its refresh token works once: a tab that used it after another
	 * would be refused, and would remove the session the first one had just
	 * stored. A tab that waited finds the new session and takes it.
	 */
	private renewOnce(): Promise<User | null> {
		return navigator.locks.request(REFRESH_LOCK, async () => {
			const stored = await this.userManager.getUser()
			if (!stored) {
				// Ended by an earlier renewal, and nothing has told the fan to sign in.
				if (this.rejection) throw this.rejection
				return null
			}
			const renewedElsewhere =
				stored.access_token !== this.user?.access_token &&
				!isExpiringWithinSkew(stored)
			if (renewedElsewhere) {
				this.updateState(stored)
				return stored
			}
			try {
				return await this.userManager.signinSilent()
			} catch (err) {
				// Before the lock is released, so that a waiting tab does not find the
				// spent session, and a session stored later is not the one removed.
				if (isRefreshTokenRefused(err)) {
					this.logger.warn('Refresh token rejected; ending the session')
					const rejection = new SessionRejectedError({ cause: err })
					// At boot a rejected session leaves a guest.
					if (!this.restoring) this.rejection = rejection
					// An end already under way removes the session itself, and may be
					// waiting for the request that started this renewal.
					if (!this.ending) {
						await this.endSession('rejected')
						this.updateState(null)
					}
					throw rejection
				}
				throw err
			}
		})
	}

	/**
	 * Cleanup for an INVOLUNTARY logout (unrecoverable `Unauthenticated`). Mirrors
	 * the voluntary {@link signOut} cleanup — publishes {@link SignedOut} so
	 * user-specific stores self-clear — and captures the in-app location to return
	 * to after re-authentication.
	 *
	 * Single-shot: returns `true` for the first caller (which SHOULD perform the
	 * entry-appropriate redirect — landing page for the consumer, sign-in for the
	 * consoles) and `false` for concurrent callers, so N simultaneous 401s do not
	 * fire N `signinRedirect()` calls (a double redirect races PKCE state). The
	 * latch resets naturally when the redirect unloads the app.
	 */
	public async prepareForcedReauth(returnTo?: string): Promise<boolean> {
		// The session is ending already, and whoever ends it navigates.
		if (this.reauthInFlight || this.ending) return false
		this.reauthInFlight = true
		this.rejection = null
		this.logger.info('Forced re-auth: clearing session', { returnTo })
		if (returnTo) {
			try {
				sessionStorage.setItem(
					RETURN_TO_KEY,
					JSON.stringify({ loc: returnTo, exp: Date.now() + RETURN_TO_TTL_MS }),
				)
			} catch {
				// Storage unavailable — return-to is best-effort, not fatal.
			}
		}
		await this.endSession('forced')
		return true
	}

	/**
	 * Release the single-shot forced-reauth latch. Called ONLY when the terminal
	 * hand-off after {@link prepareForcedReauth} failed to navigate away (e.g.
	 * `signinRedirect()` rejected, or a CSP blocked the location change), so the
	 * app is left signed-out but still mounted. Resetting the latch lets a later
	 * 401 retry the hand-off instead of silently skipping cleanup forever. The
	 * repeated `SignedOut`/`removeUser` on retry are idempotent no-ops.
	 */
	public releaseForcedReauthLatch(): void {
		this.reauthInFlight = false
	}

	/** Consume the stored return-to location (used by the auth callback to route
	 *  the user back to where they were). Always clears the entry. Returns null
	 *  when none is stored, the payload is malformed, or it is past its TTL (a
	 *  stale entry from an abandoned re-auth must not hijack this sign-in). */
	public takeReturnTo(): string | null {
		try {
			const raw = sessionStorage.getItem(RETURN_TO_KEY)
			if (!raw) return null
			sessionStorage.removeItem(RETURN_TO_KEY)
			const { loc, exp } = JSON.parse(raw) as { loc?: string; exp?: number }
			if (typeof loc !== 'string' || typeof exp !== 'number') return null
			if (Date.now() > exp) return null
			return loc
		} catch {
			return null
		}
	}

	/**
	 * Whether this device keeps a session, once the boot-time restore has
	 * settled. Unlike {@link isAuthenticated} it is also true while an expired
	 * token could not be renewed, as on an offline start, so it says whether
	 * anyone is signed in here at all.
	 */
	public async hasStoredSession(): Promise<boolean> {
		await this.ready
		try {
			return (await this.userManager.getUser()) !== null
		} catch (err) {
			this.logger.warn('Could not read the stored session', { error: err })
			return false
		}
	}

	private async restoreSession(): Promise<User | null> {
		const user = await this.userManager.getUser()
		if (user?.expired) {
			// Route boot restore through the shared single-flight so an early RPC
			// that 401s during boot joins this refresh instead of racing it.
			return await this.ensureFreshToken()
		}
		return user
	}

	public user: User | null = null

	public get isAuthenticated(): boolean {
		return !!this.user && !this.user.expired
	}

	private updateState(user: User | null): void {
		this.user = user
		if (user) this.rejection = null
		this.logger.info('Auth state updated', {
			isAuthenticated: this.isAuthenticated,
			user: user?.profile.preferred_username,
		})
	}

	public async signIn(options?: SignInOptions): Promise<void> {
		this.logger.info('Starting sign-in flow')
		// A sign-in carries only the return path.
		const returnTo = options?.returnTo
		const state: AuthFlowState | undefined = isInAppPath(returnTo)
			? { returnTo }
			: undefined
		// `prompt=login` forces Zitadel to re-authenticate instead of silently
		// reusing an existing SSO session. In dev this eases test-user switching;
		// callers also request it (forceLogin) to recover from a reused session
		// that resolved to the wrong org (organizer callback org enforcement).
		// Optional OIDC params are spread in a single pass so adding a new param
		// (e.g. acr_values) only requires one spread expression, not two branches.
		this.ea.publish(new AuthStarted('sign_in', options?.source))
		await this.userManager.signinRedirect({
			...(import.meta.env.DEV || options?.forceLogin
				? { prompt: 'login' }
				: {}),
			...(options?.loginHint ? { login_hint: options.loginHint } : {}),
			...(options?.uiLocales ? { ui_locales: options.uiLocales } : {}),
			...(state ? { state } : {}),
		})
	}

	public async signUp(options: SignUpOptions = {}): Promise<void> {
		this.logger.info('Starting sign-up flow')
		const state: AuthFlowState = {}
		if (isInAppPath(options.returnTo)) state.returnTo = options.returnTo
		if (options.trackEventId) state.trackEventId = options.trackEventId
		this.ea.publish(new AuthStarted('sign_up', options.source))
		await this.userManager.signinRedirect({
			prompt: 'create',
			state,
			...(options.uiLocales ? { ui_locales: options.uiLocales } : {}),
		})
	}

	public async signOut(): Promise<void> {
		this.logger.info('Starting sign-out flow')
		// Read before the session is removed: the provider ends it by this token.
		const idToken = (await this.userManager.getUser())?.id_token
		// Before the redirect, so every store clears while the app is still alive.
		await this.endSession('signed_out')
		await this.userManager.signoutRedirect({ id_token_hint: idToken })
	}

	/**
	 * End the session on this device only, without the identity provider's
	 * end-session redirect: used after the account was deleted, when the
	 * identity no longer exists (OpenSpec change `delete-fan-accounts`, design
	 * D6). Ends the session like {@link signOut}, so every store clears the
	 * account's state.
	 */
	public async signOutLocally(): Promise<void> {
		this.logger.info('Ending the session on this device')
		// removeUser fires `userUnloaded`, which clears `user`.
		await this.endSession('deleted')
	}

	public async handleCallback(): Promise<User> {
		this.logger.info('Processing auth callback')
		try {
			// The account stored before this sign-in, if any (e.g. one whose
			// session lapsed without a sign-out). Read before signinCallback
			// replaces it.
			const previousSub = (await this.userManager.getUser())?.profile.sub
			// The restore of that session may still be renewing it; exchanging the
			// code meanwhile could let the renewal overwrite the new session.
			await this.ready
			const user = await this.userManager.signinCallback()
			if (!user) {
				throw new Error('signinCallback returned no user')
			}
			if (previousSub && previousSub !== user.profile.sub) {
				// Account switch: the previous account never signed out here, so its
				// client state is still on this device. Clear it the same way a
				// sign-out does before the new account's state loads, so nothing the
				// previous account left can be shown or sent for the new one.
				this.logger.info('Account switched; clearing previous account state')
				await this.endSession('account_switch')
			}
			this.signedInThisLoad = true
			this.logger.info('Auth callback processed successfully', {
				user: user.profile.preferred_username,
			})
			this.updateState(user)
			return user
		} catch (err) {
			this.logger.error('Failed to process auth callback', err)
			throw err
		}
	}

	public getUserManager(): UserManager {
		return this.userManager
	}
}

/** The `sub` of a stored session, or null for none or an unreadable one. */
function subjectOf(stored: string | null): string | null {
	if (!stored) return null
	try {
		const sub = (JSON.parse(stored) as { profile?: { sub?: unknown } }).profile
			?.sub
		return typeof sub === 'string' ? sub : null
	} catch {
		return null
	}
}

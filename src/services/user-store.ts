import { I18N, Signals } from '@aurelia/i18n'
import { Code, ConnectError } from '@connectrpc/connect'
import { DI, IEventAggregator, ILogger, observable, resolve } from 'aurelia'

import { IEmailVerificationRpcClient } from '../adapter/rpc/client/email-verification-client'
import { IUserRpcClient } from '../adapter/rpc/client/user-client'
import { clearCheckoutIds } from '../adapter/storage/checkout-storage'
import { clearConcertsFilter } from '../adapter/storage/concerts-filter-storage'
import { clearEmailVerificationResume } from '../adapter/storage/email-verification-storage'
import {
	loadDisplayName,
	loadHome,
	saveDisplayName,
	saveHome,
} from '../adapter/storage/guest-storage'
import { clearOnboardingSeenFlags } from '../adapter/storage/onboarding-storage'
import { clearTicketPresets } from '../adapter/storage/ticket-preset-storage'
import { codeToHome, type User } from '../entities/user'
import { type FailureCause, failureCause } from '../failure/failure-cause'
import { normalizeToSupportedLanguage } from '../util/change-locale'
import { IAuthService } from './auth-service'
import {
	type AccountLoadErrorKind,
	AccountLoadFailed,
	type AccountLoadMoment,
} from './events/account-load-failed'
import { HomeChanged } from './events/home-changed'
import { SignedOut } from './events/signed-out'
import { UserLoaded } from './events/user-loaded'

export const IUserStore = DI.createInterface<IUserStore>('IUserStore', (x) =>
	x.singleton(UserStore),
)

export interface IUserStore extends UserStore {}

/**
 * Observable owner of the current user's `home`, `preferredLanguage` and
 * display name,
 * resolving guest (localStorage) vs authenticated (backend) sources
 * INTERNALLY so callers never branch on `auth.isAuthenticated`.
 *
 * Phase 5b of the entity-store layer: the authenticated `User` entity (with its
 * Get→Create chain and write-through update methods) used to live behind a
 * separate `UserService`. UserStore now
 * OWNS that logic directly, making it the single owner of the User entity in
 * addition to the guest `home` slice it already owned (that still lives here as
 * an `@observable` field, hydrated from the low-level `guest-storage` adapter on
 * construction and persisted through its `*Changed` hook).
 *
 * Every exposed value depends ONLY on observable state:
 *   - `current` is @observable.
 *   - `guestHome` and `guestDisplayName` are @observable.
 *   - `i18nLocale` mirrors the active i18n locale, kept in sync via the
 *     i18n locale-changed event. It is the single source of truth for the
 *     guest locale and for a signed-in fan whose account has not loaded (a render-time
 *     `i18n.getLocale()` read is not observable and would freeze the binding).
 */
export interface AccountLoadFailure {
	readonly kind: AccountLoadErrorKind
	/** Why, as the fan is told it when trying again can help. */
	readonly cause: FailureCause
	readonly during: AccountLoadMoment
}

function loadErrorKind(err: unknown): AccountLoadErrorKind {
	if (!(err instanceof ConnectError)) return 'other'
	switch (err.code) {
		case Code.Unavailable:
		case Code.DeadlineExceeded:
			return 'unavailable'
		case Code.AlreadyExists:
			return 'already_exists'
		case Code.FailedPrecondition:
			return 'failed_precondition'
		default:
			return 'other'
	}
}

export class UserStore {
	private readonly logger = resolve(ILogger).scopeTo('UserStore')
	private readonly rpcClient = resolve(IUserRpcClient)
	private readonly emailVerifications = resolve(IEmailVerificationRpcClient)
	private readonly auth = resolve(IAuthService)
	private readonly i18n = resolve(I18N)
	private readonly ea = resolve(IEventAggregator)

	// `current` is the single source of truth for the authenticated user
	// entity. Marked @observable so any view-model that binds to
	// `userStore.current` (directly OR through a computed getter such as
	// SettingsRoute.currentLocale / SettingsRoute.currentHome) re-evaluates
	// automatically when the entity changes — no component-local mirror
	// state, no manual write-back. Every mutation method below assigns
	// through `this.current = ...` so the notification fires exactly once
	// per change.
	//
	// Why a public @observable field and not `@observable private _current`
	// + `public get current()`:
	// Aurelia 2's expression observer subscribes to the property accessed
	// in the binding AST. For a binding like `userStore.current` it sets
	// up an observer on the `current` member of the store instance. When
	// `current` is a plain field, the @observable setter's synchronous
	// notification is exactly the channel the observer subscribes to —
	// reactivity is direct and predictable. When `current` is a *getter*
	// that returns a separately-@observable `_current`, the observer would
	// need to track the dependency through the getter body, which only
	// works reliably for getters marked `@computed` and for objects under
	// proxy observation; services injected via DI are not guaranteed to be
	// proxied in every config. The encapsulation cost here is small — the
	// `readonly` declaration on `IUserStore.current` is the effective
	// contract for every consumer that resolves via DI, since DI always
	// returns the interface type. Production code never resolves the
	// concrete class.
	@observable public current: User | undefined = undefined
	// Counts the changes this device made to `current`: a read asked for before
	// one of them is older than what it holds.
	private changes = 0

	/** The last load of the signed-in fan's User, when it failed. */
	@observable public loadFailure: AccountLoadFailure | null = null

	/** The load under way; every caller shares its outcome. */
	private loadInFlight: Promise<User | undefined> | null = null
	/** How many sessions have ended since the app started. */
	private ended = 0
	/** This session's `UserLoaded` once published: what waits for it. */
	private loaded: Promise<void> | null = null
	/** Whether this session's account was created by its load. */
	private created = false
	/** Whether this session's first failed load was published. */
	private failureReported = false

	/**
	 * Guest (unauthenticated) home area (ISO 3166-2 code). First-class
	 * @observable owner, hydrated from localStorage and persisted via
	 * `guestHomeChanged`, so any binding that reads the guest home re-evaluates
	 * when it changes.
	 */
	@observable public guestHome: string | null = loadHome()

	/** The guest's display name, kept on the device like the guest home. */
	@observable public guestDisplayName: string | null = loadDisplayName()

	/**
	 * Reactive mirror of the active i18n locale, normalized to a supported
	 * code. Seeded from the current locale and updated whenever i18n publishes
	 * a locale change. Used as the observable language of a guest and of a
	 * signed-in fan whose account has not loaded — replacing the unobservable
	 * `i18n.getLocale()` read that froze the guest selector highlight.
	 */
	@observable private i18nLocale: string = normalizeToSupportedLanguage(
		this.i18n.getLocale(),
	)

	constructor() {
		// Sign-out and account switch: forget the previous account's User so no
		// later read or write can act on it (design D15 of unify-ticket-sales).
		// The the Concerts view filter kept on the device goes too, so the next person
		// on this device does not inherit the area and period; so do the
		// designs chosen for the account's tickets. A guest home a failed sign-in
		// left behind is dropped as well.
		this.ea.subscribe(SignedOut, (event) => {
			this.ended++
			this.loadInFlight = null
			this.loaded = null
			this.created = false
			this.failureReported = false
			this.loadFailure = null
			this.clear()
			// Kept for this tab alone, unlike the rest.
			clearEmailVerificationResume()
			if (event.nextAccountStored) return
			this.guestHome = null
			this.forgetGuestDisplayName()
			clearConcertsFilter()
			clearTicketPresets()
			clearCheckoutIds()
		})
		// The i18n subsystem publishes `{ oldLocale, newLocale }` on this EA
		// channel after every successful setLocale. Mirroring it into an
		// @observable is what makes `currentLanguage` re-evaluate for a guest
		// without a render-time getLocale() read.
		this.ea.subscribe(
			Signals.I18N_EA_CHANNEL,
			(payload: { oldLocale: string; newLocale: string }) => {
				this.i18nLocale = normalizeToSupportedLanguage(payload.newLocale)
			},
		)
	}

	/**
	 * The current user's home area (ISO 3166-2 level1 code), or `null` when
	 * unset. Authenticated: the backend `User.home.level1`. Guest: the
	 * observable guest home. Resolved internally — callers must NOT branch on
	 * auth state.
	 */
	public get currentHome(): string | null {
		if (this.auth.isAuthenticated) {
			return this.current?.home?.level1 ?? null
		}
		return this.guestHome
	}

	/**
	 * Whether a signed-in fan's User could not be loaded: a screen that cannot
	 * say anything right without it shows that instead of its content.
	 */
	public get accountFailed(): boolean {
		return this.auth.isAuthenticated && this.loadFailure !== null
	}

	/**
	 * Whether the person has no home area, so the Timetable and My Artists ask
	 * for one: a guest who has not chosen one, or a signed-in fan whose account
	 * has none. A signed-in fan whose account has not loaded is not asked; the
	 * missing account is not a missing home.
	 */
	public get needsHome(): boolean {
		if (this.auth.isAuthenticated) {
			return this.current !== undefined && !this.current.home?.level1
		}
		return !this.guestHome
	}

	/**
	 * Save the home area the person chose (ISO 3166-2 level1 code): through
	 * `UserService.SetHome` for a signed-in fan, on the device for a guest.
	 * Rejects when SetHome fails, so the caller can ask again.
	 */
	public async saveHome(code: string): Promise<void> {
		if (this.auth.isAuthenticated) {
			await this.updateHome(codeToHome(code))
			return
		}
		this.setGuestHome(code)
	}

	/**
	 * The display name the person's images show, or `null` for none: the
	 * signed-in fan's `User.displayName`, or the guest's on the device.
	 */
	public get currentDisplayName(): string | null {
		if (this.auth.isAuthenticated) {
			return this.current?.displayName ?? null
		}
		return this.guestDisplayName
	}

	/**
	 * Save the display name, or remove it with `null`: through
	 * `UserService.SetDisplayName` for a signed-in fan, on the device for a
	 * guest. The name MUST follow the rule. Rejects when SetDisplayName fails.
	 */
	public async saveDisplayName(name: string | null): Promise<void> {
		if (!this.auth.isAuthenticated) {
			this.guestDisplayName = name
			return
		}
		const session = this.ended
		const updated = await this.rpcClient.setDisplayName(name)
		if (updated) {
			this.changed(updated, session)
		} else if (this.current) {
			this.changed({ ...this.current, displayName: name ?? undefined }, session)
		}
	}

	/**
	 * The current user's effective preferred language (ISO 639-1 code).
	 *
	 * Authenticated: `User.preferredLanguage`, normalized to a SUPPORTED code
	 * so a non-supported backend tag ('en-US') still maps to a value the
	 * selector can highlight ('en'). Until the account has loaded, the observable
	 * `i18nLocale` mirror. This getter is a PURE projection of observable state
	 * and never issues an RPC.
	 *
	 * Guest: the observable `i18nLocale` mirror, which always equals the active
	 * i18n locale — so the selector highlight can never drift from the rendered
	 * UI. The anonymous locale has a single persisted source
	 * (`localStorage['language']`, the i18next detector cache); there is no
	 * separate guest-language key to reconcile.
	 *
	 * NEVER reads a render-time `i18n.getLocale()`; every branch resolves to
	 * observable state so dependent bindings re-evaluate on change.
	 */
	public get currentLanguage(): string {
		if (this.auth.isAuthenticated) {
			if (this.current) {
				return normalizeToSupportedLanguage(this.current.preferredLanguage)
			}
			return this.i18nLocale
		}
		return this.i18nLocale
	}

	// Resolves the authenticated user via:
	//   1. in-memory value (already hydrated this session)
	//   2. UserService.Get for the signed-in caller
	//   3. recovery: idempotent Create using the JWT email when Get answers
	//      NotFound — covers the first sign-up and any boot path
	//      (auth-callback, UserHydrationTask, direct timetable reload) that needs
	//      a guaranteed user.
	// No request names the user: the backend takes the caller from the token.
	//
	// A new account is created with the guest home and display name, so the
	// guest's choices are saved with it; an existing account keeps its own.
	// Either way both leave the device once the account is loaded, so one that
	// outlived its sign-in (the callback could not load or create the account) is settled by
	// the next load.
	public ensureLoaded(preferredLanguage: string): Promise<User | undefined> {
		if (this.current) return Promise.resolve(this.current)
		if (this.loadInFlight) return this.loadInFlight
		const load = this.load(preferredLanguage).finally(() => {
			if (this.loadInFlight === load) this.loadInFlight = null
		})
		this.loadInFlight = load
		return load
	}

	private async load(preferredLanguage: string): Promise<User | undefined> {
		const ended = this.ended
		try {
			const user = await this.readOrCreate(preferredLanguage)
			if (ended !== this.ended) return this.current
			if (!user) {
				this.fail('other', 'service')
				return undefined
			}
			await this.reportLoaded(user)
			return user
		} catch (err) {
			// A load the end of its session cut off says nothing about an account.
			if (ended === this.ended) this.fail(loadErrorKind(err), failureCause(err))
			throw err
		}
	}

	/**
	 * The User is here, whether a load or a write brought it: a failed load is
	 * over, and the session's first one is published. Resolves once what
	 * follows it has settled.
	 */
	private reportLoaded(user: User): Promise<void> {
		this.loadFailure = null
		if (!this.loaded) {
			const loaded = new UserLoaded(user.id, this.created)
			// Read in a microtask, after the subscribers gave their work.
			this.loaded = Promise.resolve().then(() => loaded.settled())
			this.ea.publish(loaded)
		}
		return this.loaded
	}

	private fail(kind: AccountLoadErrorKind, cause: FailureCause): void {
		const during = this.auth.signedInThisLoad ? 'sign_in' : 'start'
		this.loadFailure = { kind, cause, during }
		if (this.failureReported) return
		this.failureReported = true
		this.ea.publish(new AccountLoadFailed(kind, during))
	}

	private async readOrCreate(
		preferredLanguage: string,
	): Promise<User | undefined> {
		try {
			this.logger.info('Loading user profile from backend')
			const changes = this.changes
			const user = await this.rpcClient.get()
			if (this.changes !== changes) {
				return this.current
			}
			this.current = user
			this.guestHome = null
			this.forgetGuestDisplayName()
			return this.current
		} catch (err) {
			if (!(err instanceof ConnectError && err.code === Code.NotFound)) {
				throw err
			}
		}

		// The one read of the token's email: Create takes the address from the
		// sign-in identity and ignores this one, but the request still has to
		// carry a well-formed one. Everywhere else the User's email is used.
		const email = this.auth.user?.profile.email
		if (!email) {
			this.logger.warn(
				'No user for this identity and no email in auth claims; cannot bootstrap user',
			)
			return undefined
		}

		const home = this.guestHome ? codeToHome(this.guestHome) : undefined
		// Create requires preferred_language; pass the current effective locale
		// so the new row carries the language the visitor was experiencing.
		this.logger.info('Bootstrapping via idempotent Create (no user yet)')
		const session = this.ended
		const user = await this.rpcClient.create(
			email,
			preferredLanguage,
			home,
			this.guestDisplayName ?? undefined,
		)
		if (session === this.ended) this.created = true
		this.changed(user, session)
		if (this.current) {
			this.guestHome = null
			this.forgetGuestDisplayName()
		}
		return this.current
	}

	/**
	 * Forget the signed-in account's User. Runs on `SignedOut` (sign-out,
	 * forced re-auth, account switch) and is idempotent.
	 */
	public clear(): void {
		this.changes++
		this.current = undefined
		this.logger.info('User profile cleared')
	}

	public async updateHome(home: {
		countryCode: string
		level1: string
	}): Promise<User | undefined> {
		const session = this.ended
		const updated = await this.rpcClient.setHome(home)
		// Same write-through pattern as updatePreferredLanguage: on a
		// populated response use the DB-authoritative entity; on an
		// empty response patch the cached field locally rather than
		// wiping `current` and losing the rest of the profile.
		if (updated) {
			this.changed(updated, session)
		} else if (this.current) {
			this.changed({ ...this.current, home }, session)
		}
		this.ea.publish(new HomeChanged())
		return this.current
	}

	public async updatePreferredLanguage(
		preferredLanguage: string,
	): Promise<User | undefined> {
		const session = this.ended
		const updated = await this.rpcClient.setPreferredLanguage(preferredLanguage)
		// Use the DB-authoritative entity when the server returned the user. If
		// it omitted the user field, patch the cached field locally with the
		// value we successfully sent rather than wiping `current`.
		if (updated) {
			this.changed(updated, session)
		} else if (this.current) {
			this.changed({ ...this.current, preferredLanguage }, session)
		}
		return this.current
	}

	/**
	 * Change the full name, phone number or both shown on the fan's tickets
	 * (`UserService.Update`). `phoneNumber` MUST be in E.164 form. The returned
	 * User replaces `current`, so every binding shows the saved values.
	 */
	public async updatePersonalDetails(details: {
		fullName?: string
		phoneNumber?: string
	}): Promise<User | undefined> {
		const session = this.ended
		const updated = await this.rpcClient.update(details)
		if (updated) {
			this.changed(updated, session)
		} else if (this.current) {
			this.changed({ ...this.current, ...details }, session)
		}
		return this.current
	}

	/**
	 * Read the signed-in fan's User again (`UserService.Get`), so a change made
	 * since it was loaded, on this device or another, shows: whether the email
	 * is verified, and the email itself. Rejects when it cannot be read, and
	 * `current` then stays as it was.
	 */
	public async refresh(): Promise<User | undefined> {
		const changes = this.changes
		const user = await this.rpcClient.get()
		if (this.changes !== changes) return this.current
		if (user) {
			this.current = user
			await this.reportLoaded(user)
		}
		return user
	}

	/**
	 * Replace `current` with what this device just changed. An answer that
	 * arrives after the session it was asked in has ended is dropped.
	 */
	private changed(user: User | undefined, session: number): void {
		if (session !== this.ended) return
		this.changes++
		this.current = user
		if (user) void this.reportLoaded(user)
	}

	/**
	 * Confirm the fan's EmailVerification with the code from the email
	 * (`EmailVerificationService.Confirm`). The returned User, with its email
	 * verified, replaces `current`.
	 */
	public async confirmEmail(code: string): Promise<User> {
		const session = this.ended
		const user = await this.emailVerifications.confirm(code)
		this.changed(user, session)
		return user
	}

	/**
	 * Set the guest home area (ISO 3166-2 code). Persisted via
	 * `guestHomeChanged`. Used by the unauthenticated home-selection paths
	 * (onboarding home selector, timetable region setup).
	 */
	public setGuestHome(code: string): void {
		this.guestHome = code
		this.logger.info('Local home set', { home: code })
		this.ea.publish(new HomeChanged())
	}

	/**
	 * Reset the guest home slice, the per-level hype snack flags and the kept
	 * Concerts view filter; the seen guide moments stay. Used by the auth
	 * callback's onboarding hand-off once sign-up (or sign-in) completes. The
	 * welcome route never calls it: [Get Started] and [Log In] keep the guest
	 * data.
	 * Does NOT touch the follow queue (owned by FollowStore) and does NOT touch
	 * the locale: the anonymous locale lives solely in the i18next detector's
	 * `language` key, which persists across this reset, preserving the
	 * cancelled-login behavior with no decoupling to reason about.
	 */
	/**
	 * Forget how the guest had the screens set up, at a sign-in. The guest's
	 * home area and display name stay until the User is loaded.
	 */
	public clearGuestViewState(): void {
		clearOnboardingSeenFlags()
		clearConcertsFilter()
		this.logger.info('Guest view state cleared')
	}

	/**
	 * Drop the guest's display name. The stored value is removed even when the
	 * field already reads `null`, as it does for a value that breaks the rule.
	 */
	private forgetGuestDisplayName(): void {
		this.guestDisplayName = null
		saveDisplayName(null)
	}

	/** Persist the guest's display name on change. */
	public guestDisplayNameChanged(newValue: string | null): void {
		saveDisplayName(newValue)
	}

	/**
	 * Persist guest home to localStorage on change.
	 */
	public guestHomeChanged(newValue: string | null): void {
		saveHome(newValue)
	}
}

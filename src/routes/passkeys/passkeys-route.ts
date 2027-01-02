import { I18N } from '@aurelia/i18n'
import type { NavigationInstruction } from '@aurelia/router'
import { tasksSettled } from '@aurelia/runtime'
import { ConnectError } from '@connectrpc/connect'
import { IEventAggregator, ILogger, resolve } from 'aurelia'

import { Snack } from '../../../shared/ui/snack-bar/snack'
import { IDocumentLocation } from '../../adapter/browser/document-location'
import { IPasskeyRpcClient } from '../../adapter/rpc/client/passkey-client'
import {
	savePasskeyIdsBeforeAdd,
	savePasskeyReturn,
	takePasskeyIdsBeforeAdd,
	takePasskeyReturn,
} from '../../adapter/storage/passkey-return-storage'
import {
	IPasskeyClient,
	type Passkey,
	PasskeyRequestError,
} from '../../adapter/zitadel/passkey-client'
import { IAppConfig } from '../../config/app-config'
import type { PasskeyRecord } from '../../entities/passkey'
import { type ActionFailure, actionFailure } from '../../failure/action-failure'
import { type FailureCause, failureCause } from '../../failure/failure-cause'
import { IFailureSnack } from '../../failure/failure-snack'
import { IAuthService } from '../../services/auth-service'
import {
	IFreshSignInService,
	PASSKEY_MANAGEMENT_PATH,
} from '../../services/fresh-sign-in-service'
import { IUserStore } from '../../services/user-store'
import { IViewTransitionService } from '../../services/view-transition-service'
import { currentLanguage } from '../../util/change-locale'

/**
 * A passkey as listed: the identity provider's passkey joined by id with the
 * platform's record of it, when there is one (design D7).
 */
export interface ListedPasskey extends Passkey {
	/** The passkey provider, from the record. */
	readonly providerName?: string
	/** The day it was added (the browser's time zone, `YYYY-MM-DD`), from the record. */
	readonly addedDate?: string
	/** That day, written for the fan's language. */
	readonly addedLabel?: string
	/** The row's View Transition name, so a removed row animates on its own. */
	readonly rowName?: string
}

/** Where the passkey list stands. */
export type PasskeyListState = 'loading' | 'ready' | 'error'

/**
 * Passkey management (`/settings/passkeys`, design D3-D5): lists the passkeys
 * of the fan's identity, adds one on the device in hand and removes others.
 *
 * It opens only with the passkey-management token, which the hosted login
 * issues after the fan signs in again. Without one, canLoad sends the fan to
 * the hosted login, which returns through `/auth/passkeys-callback`. Leaving
 * the screen discards the token, so the next opening asks for a sign-in again.
 */
export class PasskeysRoute {
	private readonly auth = resolve(IAuthService)
	private readonly userStore = resolve(IUserStore)
	private readonly freshSignIn = resolve(IFreshSignInService)
	private readonly client = resolve(IPasskeyClient)
	private readonly records = resolve(IPasskeyRpcClient)
	private readonly location = resolve(IDocumentLocation)
	private readonly config = resolve(IAppConfig)
	private readonly i18n = resolve(I18N)
	private readonly transitions = resolve(IViewTransitionService)
	private readonly ea = resolve(IEventAggregator)
	private readonly failureSnack = resolve(IFailureSnack)
	private readonly logger = resolve(ILogger).scopeTo('PasskeysRoute')

	public passkeys: ListedPasskey[] = []
	public listState: PasskeyListState = 'loading'
	/** Why the last read failed, for the page error. */
	public cause: FailureCause = 'service'
	/** The passkey whose removal awaits confirmation; null when none. */
	public pendingRemoval: ListedPasskey | null = null

	/** The page's own element, set by the template. */
	public page?: HTMLElement
	/** Why the last press of 削除する removed nothing. */
	public removalFailure: ActionFailure | null = null
	/** The fan has left the screen. */
	private left = false
	public removing = false

	/**
	 * The last passkey cannot be removed from the app: the identity provider
	 * allows it, so the guard lives here (design D5).
	 */
	public get canRemove(): boolean {
		return this.passkeys.length > 1
	}

	public get confirmOpen(): boolean {
		return this.pendingRemoval !== null
	}

	public async canLoad(): Promise<boolean | NavigationInstruction> {
		await this.auth.ready
		if (!this.auth.isAuthenticated) return '/settings'
		if (this.freshSignIn.sessionFor('passkeys')) return true
		await this.reauthenticate()
		return false
	}

	public loading(): void {
		// Not awaited: the screen shows its loading state while the list loads.
		void this.load()
	}

	public attached(): void {
		// A browser back from the hosted login may restore this page from the
		// bfcache: no route hook runs then, so re-list on `pageshow`.
		window.addEventListener('pageshow', this.onPageShow)
	}

	public detaching(): void {
		window.removeEventListener('pageshow', this.onPageShow)
	}

	public unloading(): void {
		this.left = true
		this.freshSignIn.discard()
	}

	private readonly onPageShow = (event: PageTransitionEvent): void => {
		if (event.persisted) void this.load()
	}

	/** Read the passkey list; also the retry of a failed read. */
	public async load(): Promise<void> {
		// A page error stays while it tries again.
		if (this.listState !== 'error') this.listState = 'loading'
		try {
			const [passkeys, records] = await Promise.all([
				this.client.list(),
				this.loadRecords(),
			])
			this.passkeys = this.join(passkeys, records)
			this.listState = 'ready'
			this.compareWithBeforeAdd()
		} catch (err) {
			if (!(err instanceof PasskeyRequestError)) throw err
			this.logger.warn('Failed to list passkeys', { failure: err.failure })
			if (this.left) return
			if (err.failure === 'unauthenticated') {
				await this.reauthenticate()
				return
			}
			this.cause = failureCause(err)
			this.listState = 'error'
		}
	}

	/**
	 * After an add attempt, compare the list with the ids saved before leaving
	 * and say once, in a snack, whether a passkey was added. A refused creation (the
	 * device's passkey manager already holds one) leaves the list unchanged.
	 */
	private compareWithBeforeAdd(): void {
		const before = takePasskeyIdsBeforeAdd()
		if (!before) return
		// A browser back skips the root route; drop its marker so it cannot
		// redirect a later visit.
		takePasskeyReturn()
		const known = new Set(before)
		const added = this.passkeys.some((p) => !known.has(p.id))
		// A snack, so the outcome is not missed above the list.
		this.ea.publish(
			new Snack(
				this.i18n.tr(
					added ? 'passkeys.addOutcome.added' : 'passkeys.addOutcome.notAdded',
				),
				'info',
			),
		)
	}

	/**
	 * The platform's records. They only add detail, so a failure leaves the
	 * identity provider's list shown with names only.
	 */
	private async loadRecords(): Promise<PasskeyRecord[]> {
		try {
			return await this.records.list()
		} catch (err) {
			if (!(err instanceof ConnectError)) throw err
			this.logger.warn('Failed to read passkey records', { code: err.code })
			return []
		}
	}

	private join(passkeys: Passkey[], records: PasskeyRecord[]): ListedPasskey[] {
		const byId = new Map(records.map((r) => [r.id, r]))
		const locale = this.i18n.getLocale()
		return passkeys.map((passkey) => {
			const record = byId.get(passkey.id)
			const created = record?.createTime
			return {
				...passkey,
				rowName: `passkey-${passkey.id}`,
				...(record?.providerName ? { providerName: record.providerName } : {}),
				...(created
					? {
							// en-CA writes the ISO calendar date.
							// A moment in the past reads in the viewer's own time zone.
							addedDate: new Intl.DateTimeFormat('en-CA').format(created),
							addedLabel: new Intl.DateTimeFormat(locale, {
								dateStyle: 'medium',
							}).format(created),
						}
					: {}),
			}
		})
	}

	public askRemoval(passkey: ListedPasskey): void {
		if (!this.canRemove) return
		this.removalFailure = null
		this.pendingRemoval = passkey
	}

	public cancelRemoval(): void {
		this.pendingRemoval = null
		this.removalFailure = null
	}

	/** Remove the confirmed passkey; also the retry of a failed removal. */
	public async confirmRemoval(): Promise<void> {
		const passkey = this.pendingRemoval
		if (!passkey || this.removing || !this.canRemove) return
		this.removing = true
		this.removalFailure = null
		try {
			await this.client.remove(passkey.id)
		} catch (err) {
			this.removing = false
			if (!(err instanceof PasskeyRequestError)) throw err
			this.logger.warn('Failed to remove a passkey', { failure: err.failure })
			// Only a fan who is still here is sent to the hosted login.
			if (err.failure === 'unauthenticated' && !this.left) {
				await this.reauthenticate()
				return
			}
			// The list stays as it was; the sheet offers to try again.
			this.removalFailure = this.failureSnack.beside(
				!this.left && this.pendingRemoval === passkey,
				actionFailure('passkeys.confirm.failed', err),
			)
			return
		}
		try {
			// The fan still counts as removing while the row leaves: until the
			// sheet has closed, a second tap on the confirm button would remove
			// the passkey again. Each row is named (`passkeys-route.css`), so the
			// removed one fades out and the rows below move up, not jump.
			await this.transitions.run(() => {
				this.passkeys = this.passkeys.filter((p) => p.id !== passkey.id)
				this.pendingRemoval = null
			})
		} finally {
			this.removing = false
		}
		await this.focusAfterRemoval()
	}

	/**
	 * The removed passkey's button is gone and the sheet that asked has closed,
	 * so focus would fall to the document. It goes to the next passkey's remove
	 * button, or to the page when none can be removed.
	 */
	private async focusAfterRemoval(): Promise<void> {
		await tasksSettled()
		const next = this.page?.querySelector<HTMLElement>(
			'[data-testid="passkeys-remove"]:not(:disabled)',
		)
		;(next ?? this.page)?.focus()
	}

	/**
	 * Create a passkey on this device in the hosted login (design D4). The
	 * passkey-management sign-in has just refreshed the hosted login's session,
	 * so it registers without asking again; it then sends the fan to the app
	 * root, which reopens this screen from the stored marker.
	 */
	public async addOnThisDevice(): Promise<void> {
		const email = await this.userEmail()
		if (email === null || this.left) return
		savePasskeyIdsBeforeAdd(this.passkeys.map((p) => p.id))
		savePasskeyReturn(PASSKEY_MANAGEMENT_PATH)
		const base = this.config.zitadelIssuer.replace(/\/+$/, '')
		const params = new URLSearchParams({
			loginName: email,
			organization: this.config.zitadelOrgId ?? '',
		})
		this.location.assign(`${base}/ui/v2/login/passkey/set?${params}`)
	}

	/**
	 * The email that names the fan to the hosted login, read now when the start
	 * of the app could not. Null, and said in a snack, when it cannot be.
	 */
	private async userEmail(): Promise<string | null> {
		let failure: unknown
		try {
			const user = this.userStore.current ?? (await this.userStore.refresh())
			if (user) return user.email
		} catch (err) {
			if (!(err instanceof ConnectError)) throw err
			this.logger.warn('Failed to read the User', { code: err.code })
			failure = err
		}
		if (this.left) return null
		this.failureSnack.show('passkeys.addOutcome.failed', failure)
		return null
	}

	private async reauthenticate(): Promise<void> {
		this.freshSignIn.discard()
		await this.freshSignIn.start('passkeys', {
			loginHint: this.userStore.current?.email,
			uiLocales: currentLanguage(this.i18n),
		})
	}
}

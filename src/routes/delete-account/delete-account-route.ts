import { I18N } from '@aurelia/i18n'
import type { NavigationInstruction } from '@aurelia/router'
import { Code } from '@connectrpc/connect'
import { ILogger, resolve } from 'aurelia'

import { IUserRpcClient } from '../../adapter/rpc/clients'
import { isRpcError } from '../../adapter/rpc/rpc-error'
import type { ConfirmDialog } from '../../components/confirm-dialog/confirm-dialog'
import type {
	DeletionBlocker,
	DeletionBlockerKind,
} from '../../entities/deletion-blocker'
import { tierSpec } from '../../entities/follow-plan'
import { type ActionFailure, actionFailure } from '../../failure/action-failure'
import { type FailureCause, failureCause } from '../../failure/failure-cause'
import {
	Events,
	IAnalyticsService,
} from '../../lib/analytics/analytics-service'
import { IAuthService } from '../../services/auth-service'
import { IFollowPlanStore } from '../../services/follow-plan-store'
import {
	type FreshSignInSession,
	IFreshSignInService,
} from '../../services/fresh-sign-in-service'
import { IUserStore } from '../../services/user-store'
import { currentLanguage } from '../../util/change-locale'

/** Where the read of the deletion blockers stands. */
export type BlockersState = 'loading' | 'ready' | 'error'

/**
 * Where the deletion stands: not asked yet, the call in flight, the fresh
 * sign-in or the call did not delete the account, or it is deleted.
 */
export type DeletionState = 'idle' | 'deleting' | 'notDeleted' | 'deleted'

/** The catalog key of each blocker kind's line ("… {{count}} 枚"). */
const BLOCKER_KEYS: Record<DeletionBlockerKind, string> = {
	upcomingTicket: 'deleteAccount.blockers.upcomingTicket',
	listedResale: 'deleteAccount.blockers.listedResale',
	pendingLotteryEntry: 'deleteAccount.blockers.pendingLotteryEntry',
	pendingResaleEntry: 'deleteAccount.blockers.pendingResaleEntry',
	paymentInProgress: 'deleteAccount.blockers.paymentInProgress',
	other: 'deleteAccount.blockers.other',
}

/** A blocker as listed: its catalog key and count. */
export interface ListedBlocker {
	readonly key: string
	readonly count: number
}

/**
 * The fan's withdrawal screen (`/settings/delete-account`, OpenSpec change
 * `delete-fan-accounts`, design D4-D6).
 *
 * It lists what blocks deletion (UserService.ListDeletionBlockers) and, when
 * nothing does, states what deletion means and offers the delete control.
 * Confirming sends the fan through the fresh sign-in passkey management uses;
 * the callback returns here, and the screen calls UserService.Delete with the
 * sign-in's ID token, which lives in memory only and is dropped once the call
 * returns or the fan leaves. After deletion the session is ended on this
 * device only (the identity no longer exists) and analytics stops identifying
 * the fan.
 */
export class DeleteAccountRoute {
	private readonly auth = resolve(IAuthService)
	private readonly freshSignIn = resolve(IFreshSignInService)
	private readonly users = resolve(IUserRpcClient)
	private readonly userStore = resolve(IUserStore)
	private readonly followPlan = resolve(IFollowPlanStore)
	private readonly analytics = resolve(IAnalyticsService)
	private readonly i18n = resolve(I18N)
	private readonly logger = resolve(ILogger).scopeTo('DeleteAccountRoute')

	public blockersState: BlockersState = 'loading'
	public blockers: ListedBlocker[] = []
	public deletionState: DeletionState = 'idle'
	/** The deletion that failed; the delete control is offered again. */
	public deletionFailure: ActionFailure | null = null
	/** Why the read of the blockers failed. */
	public blockersCause: FailureCause = 'service'

	/** Bound via `component.ref` to the confirmation dialog. */
	public confirmDialog?: ConfirmDialog

	/** The delete control is offered only when nothing blocks deletion. */
	public get canDelete(): boolean {
		return (
			this.blockersState === 'ready' &&
			this.blockers.length === 0 &&
			this.deletionState !== 'deleting' &&
			this.deletionState !== 'deleted'
		)
	}

	public async canLoad(): Promise<boolean | NavigationInstruction> {
		await this.auth.ready
		if (!this.auth.isAuthenticated) return '/settings'
		return true
	}

	public loading(): void {
		const session = this.freshSignIn.sessionFor('deleteAccount')
		const returned = this.freshSignIn.takeReturn('deleteAccount')
		// Not awaited: the screen shows its own progress while the calls run.
		if (session) {
			void this.deleteWith(session)
			return
		}
		// Back without a sign-in: abandoned, failed or another account.
		if (returned) this.deletionState = 'notDeleted'
		void this.loadBlockers()
	}

	public attached(): void {
		// Leaving the hosted login with the browser's back may restore this page
		// from the bfcache: no route hook runs then, so check on `pageshow`.
		window.addEventListener('pageshow', this.onPageShow)
	}

	public detaching(): void {
		window.removeEventListener('pageshow', this.onPageShow)
	}

	public unloading(): void {
		// The proof of the fresh sign-in never outlives the screen.
		this.freshSignIn.discard()
	}

	private readonly onPageShow = (event: PageTransitionEvent): void => {
		if (!event.persisted) return
		if (this.freshSignIn.takeReturn('deleteAccount')) {
			this.deletionState = 'notDeleted'
		}
	}

	/**
	 * The paid tier the deletion ends without a refund, or empty at LIVE
	 * HOUSE (no statement about a plan then).
	 */
	public get paidTierLabel(): string {
		const plan = this.followPlan.plan
		return plan && plan.tier !== 'liveHouse' ? tierSpec(plan.tier).label : ''
	}

	/** The plan could not be read, so the fan may be paying for one. */
	public get planUnknown(): boolean {
		return this.followPlan.plan === undefined
	}

	/**
	 * Read the blockers and the plan (a paid plan adds a statement); also the
	 * retry of a failed read.
	 */
	public async loadBlockers(): Promise<void> {
		// A page error stays while it tries again.
		if (this.blockersState !== 'error') this.blockersState = 'loading'
		try {
			// The plan only picks the paid-plan statement: a failed read shows the
			// one read before, or says it for any paid plan, and never blocks
			// deletion.
			const [blockers] = await Promise.all([
				this.users.listDeletionBlockers(),
				this.followPlan.refresh().catch((err: unknown) => {
					this.logger.warn('Failed to read the follow plan', { error: err })
				}),
			])
			this.blockers = blockers.map(toListed)
			this.blockersState = 'ready'
		} catch (err) {
			if (!isRpcError(err)) throw err
			this.logger.warn('Failed to read the deletion blockers', {
				code: err.code,
			})
			this.blockersCause = failureCause(err)
			this.blockersState = 'error'
		}
	}

	/**
	 * Ask in the confirmation dialog (its Cancel control takes focus); once
	 * confirmed, sign in again, and the callback brings the fan back here.
	 * The delete control shows no busy state while the fan decides: nothing
	 * has started until they confirm.
	 */
	public async askDelete(): Promise<void> {
		if (!this.canDelete) return
		const confirmed = (await this.confirmDialog?.ask()) ?? false
		if (!confirmed || !this.canDelete) return
		// What is told from here on is about this attempt.
		this.deletionState = 'idle'
		this.deletionFailure = null
		try {
			await this.signInAgain()
		} catch (err) {
			this.logger.warn('Failed to start the fresh sign-in', { error: err })
			this.deletionFailure = actionFailure('deleteAccount.deleteFailed', err)
		}
	}

	private async signInAgain(): Promise<void> {
		this.freshSignIn.discard()
		await this.freshSignIn.start('deleteAccount', {
			loginHint: this.userStore.current?.email,
			uiLocales: currentLanguage(this.i18n),
		})
	}

	private async deleteWith(session: FreshSignInSession): Promise<void> {
		this.deletionState = 'deleting'
		// The callback already refuses another account; the screen checks
		// again before it sends the proof.
		if (!session.idToken || session.userId !== this.auth.user?.profile.sub) {
			this.logger.warn('Fresh sign-in is not usable for deletion')
			this.freshSignIn.discard()
			this.deletionState = 'notDeleted'
			await this.loadBlockers()
			return
		}
		try {
			await this.users.delete(session.idToken)
		} catch (err) {
			if (!isRpcError(err)) throw err
			this.logger.warn('Account deletion failed', { code: err.code })
			// Something started meanwhile (e.g. a ticket bought in another tab):
			// show what blocks deletion now.
			this.deletionState = 'idle'
			if (err.code !== Code.FailedPrecondition) {
				this.deletionFailure = actionFailure('deleteAccount.deleteFailed', err)
			}
			await this.loadBlockers()
			return
		} finally {
			this.freshSignIn.discard()
		}
		// Reported as the fan, before signing out clears the analytics identity.
		await this.analytics.captureBeforeReset(Events.AccountDeleted, {})
		// The account is gone whatever happens next; a failure to clear the
		// stored session only leaves a token that no longer signs in.
		try {
			await this.auth.signOutLocally()
		} catch (err) {
			this.logger.warn('Failed to clear the session after deletion', err)
		}
		this.analytics.reset()
		this.deletionState = 'deleted'
	}
}

function toListed(blocker: DeletionBlocker): ListedBlocker {
	return { key: BLOCKER_KEYS[blocker.kind], count: blocker.count }
}

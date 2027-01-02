import { I18N } from '@aurelia/i18n'
import { IEventAggregator, ILogger, resolve } from 'aurelia'

import { Snack } from '../../../shared/ui/snack-bar/snack'
import { IDocumentLocation } from '../../adapter/browser/document-location'
import type { KeepPickerRequestedDetail } from '../../components/plan-list/plan-list'
import type { FollowedArtist, Hype } from '../../entities/follow'
import {
	type FollowPlan,
	type FollowPlanTier,
	keptFollows,
	tierSpec,
} from '../../entities/follow-plan'
import { type ActionFailure, actionFailure } from '../../failure/action-failure'
import { type FailureCause, failureCause } from '../../failure/failure-cause'
import { IFailureSnack } from '../../failure/failure-snack'
import { IAuthService } from '../../services/auth-service'
import { IFollowPlanStore } from '../../services/follow-plan-store'
import { IFollowStore } from '../../services/follow-store'
import { currentLanguage } from '../../util/change-locale'
import { formatPlanDate } from '../../util/plan-date'

/** Where the read of the plan and the follows stands. */
export type PlanLoadState = 'loading' | 'ready' | 'error'

/**
 * Why the keep picker is open: to choose a smaller tier (`tier`), or to pick
 * ahead of a change already coming (`scheduled`, or `failed` after a failed
 * renewal). Only `tier` schedules a change when confirmed.
 */
export type KeepReason = 'tier' | 'scheduled' | 'failed'

/** The hype levels as the My Artists table names them, highest first. */
const HYPE_LABELS: Record<Hype, string> = {
	away: '🔥🔥🔥 Away',
	nearby: '🔥🔥 Nearby',
	home: '🔥 Home',
	watch: '👀 Watch',
}

/**
 * The Plan screen (`/settings/plan`, OpenSpec
 * `components/infrastructure/fan/web/route/plan`): the follow count against
 * the plan's limit, why bigger plans cost money, the plan list, the billing
 * page, the notices of a scheduled change or a failed renewal, and the keep
 * picker, a mode of this screen where the fan chooses the artists to keep
 * when the limit drops. A guest is invited to sign in instead.
 */
export class PlanRoute {
	public readonly auth = resolve(IAuthService)
	private readonly followPlan = resolve(IFollowPlanStore)
	private readonly followStore = resolve(IFollowStore)
	private readonly ea = resolve(IEventAggregator)
	private readonly failureSnack = resolve(IFailureSnack)
	/** Why the last press of the keep picker's button saved nothing. */
	public keepFailure: ActionFailure | null = null
	private readonly i18n = resolve(I18N)
	private readonly logger = resolve(ILogger).scopeTo('PlanRoute')
	private readonly location = resolve(IDocumentLocation)

	public loadState: PlanLoadState = 'loading'
	/** Why the last read failed, for the page error. */
	public cause: FailureCause = 'service'

	/** The keep picker is open for this reason; null shows the plans. */
	public keepReason: KeepReason | null = null
	/** The smaller tier the picker was opened to choose. */
	public keepTier: FollowPlanTier | null = null
	/** The ids the fan has selected in the picker. */
	public selected: string[] = []

	public loading(): void {
		if (!this.auth.isAuthenticated) return
		void this.load()
	}

	public async load(): Promise<void> {
		// A page error stays while it tries again.
		if (this.loadState !== 'error') this.loadState = 'loading'
		try {
			await Promise.all([
				this.followPlan.refresh(),
				this.followStore.listFollowed(),
			])
			this.loadState = 'ready'
		} catch (err) {
			this.logger.warn('Loading the plan failed', { error: err })
			this.cause = failureCause(err)
			this.loadState = 'error'
		}
	}

	/**
	 * The fan's follows as the store has them now: guest follows still being
	 * merged after a sign-up started here are counted as they are merged, and a
	 * refused unfollow counts again.
	 */
	public get follows(): FollowedArtist[] {
		return [...this.followStore.follows.values()]
	}

	public get plan(): FollowPlan | undefined {
		return this.followPlan.plan
	}

	public get followCount(): number {
		return this.follows.length
	}

	public get limit(): number {
		return this.plan ? tierSpec(this.plan.tier).followLimit : 0
	}

	/** The bar's fill, `0%` to `100%`. */
	public get usageFill(): string {
		if (!this.limit) return '0%'
		const percent = Math.min(100, (this.followCount / this.limit) * 100)
		return `${Math.round(percent)}%`
	}

	public get paymentFailed(): boolean {
		return this.plan?.status === 'paymentFailed'
	}

	public get periodEndLabel(): string {
		const end = this.plan?.periodEndTime
		return end ? formatPlanDate(end, currentLanguage(this.i18n)) : ''
	}

	public get nextTierLabel(): string {
		return this.plan?.nextTier ? tierSpec(this.plan.nextTier).label : ''
	}

	public get nextTierLimit(): number {
		return this.plan?.nextTier ? tierSpec(this.plan.nextTier).followLimit : 0
	}

	/** A smaller tier is scheduled and the fan follows more than it allows. */
	public get scheduledOverLimit(): boolean {
		return !!this.plan?.nextTier && this.followCount > this.nextTierLimit
	}

	/** After a failed renewal the plan may return to LIVE HOUSE (30). */
	public get failedOverLimit(): boolean {
		return this.followCount > tierSpec('liveHouse').followLimit
	}

	// --- Keep picker ---

	/** The limit the picks must fit. */
	public get keepLimit(): number {
		if (this.keepReason === 'tier' && this.keepTier) {
			return tierSpec(this.keepTier).followLimit
		}
		if (this.keepReason === 'scheduled' && this.plan?.nextTier) {
			return tierSpec(this.plan.nextTier).followLimit
		}
		return tierSpec('liveHouse').followLimit
	}

	public get keepTierLabel(): string {
		return this.keepTier ? tierSpec(this.keepTier).label : ''
	}

	public get selectedCount(): number {
		return this.picks.length
	}

	/** The selected artists the fan still follows: a follow may be refused meanwhile. */
	private get picks(): string[] {
		return this.selected.filter((id) => this.followStore.follows.has(id))
	}

	/** How many more the fan must deselect; 0 when the picks fit. */
	public get overBy(): number {
		return Math.max(0, this.selectedCount - this.keepLimit)
	}

	public hypeLabel(hype: Hype): string {
		return HYPE_LABELS[hype]
	}

	public onKeepPickerRequested(
		event: CustomEvent<KeepPickerRequestedDetail>,
	): void {
		this.openKeepPicker('tier', event.detail.tier)
	}

	/**
	 * Open the picker with the earlier picks selected, or, with none, the
	 * artists the FollowPlan rule would keep.
	 */
	public openKeepPicker(
		reason: KeepReason,
		tier: FollowPlanTier | null = null,
	): void {
		this.keepReason = reason
		this.keepTier = tier
		const picks = this.plan?.keptArtistIds ?? []
		const followed = new Set(this.follows.map((f) => f.artist.id))
		const earlier = picks.filter((id) => followed.has(id))
		this.selected =
			earlier.length > 0
				? earlier.slice(0, this.keepLimit)
				: keptFollows(this.follows, [], this.keepLimit).map((f) => f.artist.id)
	}

	/** Picks still being saved have no picker to tell their failure in. */
	public unbinding(): void {
		this.closeKeepPicker()
	}

	public closeKeepPicker(): void {
		this.keepFailure = null
		this.keepReason = null
		this.keepTier = null
		this.selected = []
	}

	public isSelected(id: string, selected: readonly string[]): boolean {
		return selected.includes(id)
	}

	public toggle(id: string): void {
		this.selected = this.selected.includes(id)
			? this.selected.filter((s) => s !== id)
			: [...this.selected, id]
	}

	/** Store the picks and, when choosing a smaller tier, schedule it. */
	public async confirmKeep(): Promise<void> {
		if (this.overBy > 0 || !this.keepReason) return
		const tier = this.keepReason === 'tier' ? this.keepTier : null
		this.keepFailure = null
		try {
			await this.followPlan.setKeptArtists(this.picks)
			if (tier) await this.followPlan.setTier(tier)
		} catch (err) {
			this.logger.warn('Keeping the picks failed', { tier, error: err })
			this.keepFailure = this.failureSnack.beside(
				this.keepReason !== null,
				actionFailure('plan.keep.saveFailed', err),
			)
			return
		}
		this.closeKeepPicker()
		const message = tier
			? this.i18n.tr('planList.downgrade.body', {
					tier: tierSpec(tier).label,
					date: this.periodEndLabel,
				})
			: this.i18n.tr('plan.keep.saved')
		this.ea.publish(new Snack(message, 'info'))
	}

	/** お支払い方法と領収書 / カードを更新する: the payment provider's page. */
	public async openBillingPage(): Promise<void> {
		try {
			this.location.assign(await this.followPlan.openBillingPage())
		} catch (err) {
			this.logger.warn('Opening the billing page failed', { error: err })
			this.failureSnack.show('planList.billingFailed', err)
		}
	}

	public async signIn(): Promise<void> {
		await this.auth.signIn({
			uiLocales: currentLanguage(this.i18n),
			source: 'plan',
		})
	}

	/** A sign-up started here comes back here, to the plans it was asked for. */
	public async signUp(): Promise<void> {
		await this.auth.signUp({
			uiLocales: currentLanguage(this.i18n),
			source: 'plan',
			returnTo: '/settings/plan',
		})
	}
}

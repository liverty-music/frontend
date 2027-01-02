import { I18N } from '@aurelia/i18n'
import { IRouter, IRouterEvents } from '@aurelia/router'
import { type IDisposable, IEventAggregator, ILogger, resolve } from 'aurelia'

import { Snack } from '../../../shared/ui/snack-bar/snack'
import { IAppConfig } from '../../config/app-config'
import type { Artist } from '../../entities/artist'
import { type FollowPlan, tierSpec } from '../../entities/follow-plan'
import { IFailureSnack } from '../../failure/failure-snack'
import {
	Events,
	IAnalyticsService,
} from '../../lib/analytics/analytics-service'
import {
	followScreen,
	tierProperty,
} from '../../lib/analytics/follow-properties'
import type { FollowScreen } from '../../services/analytics-events'
import { IAuthService } from '../../services/auth-service'
import { IFollowPlanStore } from '../../services/follow-plan-store'
import {
	ArtistFollowedAfterUpgrade,
	FollowLimitReached,
	FollowLimitReachedError,
	reportFollowRefusal,
} from '../../services/follow-refusal'
import { IFollowStore, type SaveOutcome } from '../../services/follow-store'
import { currentLanguage } from '../../util/change-locale'
import type { PlanSheet } from '../plan-list/plan-list'
import { sellsPaidPlans } from '../plan-list/sells-paid-plans'

/**
 * The follow-limit sheet (OpenSpec
 * `components/infrastructure/fan/web/global/follow-limit-sheet`). The shell
 * hosts one; every follow control opens it by publishing
 * {@link FollowLimitReached} for the artist it could not follow.
 *
 * A signed-in fan sees the plan list with the limit sheet's buttons; once a
 * bigger tier shows on the plan (`plan-changed`), the tapped artist is
 * followed and {@link ArtistFollowedAfterUpgrade} tells the control. A guest
 * is invited to sign up instead, because a guest cannot pay.
 */
export class FollowLimitSheet {
	public open = false
	/** The artist whose follow opened the sheet. */
	public artist: Artist | null = null
	/**
	 * At ARENA no bigger plan exists: only 整理する and 閉じる are offered. Set
	 * when the sheet opens and kept while it is open, so a change to ARENA in
	 * the plan list does not tear the list down before it reports the change.
	 */
	public atBiggest = false
	/** The plan list's confirmation sheet open above this one, if any. */
	public planSheet: PlanSheet = null
	/** The plan list has a payment or tier change in flight. */
	public planBusy = false
	/** The follow `show()` makes when the plan read again allows it. */
	private pendingFollow: {
		artistId: string
		following: Promise<SaveOutcome>
	} | null = null

	private readonly auth = resolve(IAuthService)
	private readonly followPlan = resolve(IFollowPlanStore)
	private readonly followStore = resolve(IFollowStore)
	private readonly ea = resolve(IEventAggregator)
	private readonly failureSnack = resolve(IFailureSnack)
	private readonly i18n = resolve(I18N)
	private readonly router = resolve(IRouter)
	private readonly routerEvents = resolve(IRouterEvents)
	private readonly logger = resolve(ILogger).scopeTo('FollowLimitSheet')
	private readonly analytics = resolve(IAnalyticsService)
	private readonly paidPlansOnSale = sellsPaidPlans(resolve(IAppConfig))
	private subscriptions: IDisposable[] = []

	public get isGuest(): boolean {
		return !this.auth.isAuthenticated
	}

	/** What the fan can do now; a bigger plan is named only while on sale. */
	public get bodyKey(): string {
		if (this.atBiggest) return 'followLimit.bodyMax'
		return this.paidPlansOnSale
			? 'followLimit.body'
			: 'followLimit.bodyUnfollow'
	}

	public get guestBodyKey(): string {
		return this.paidPlansOnSale
			? 'followLimit.guestBody'
			: 'followLimit.guestBodyCarryOver'
	}

	public get plan(): FollowPlan | undefined {
		return this.followPlan.plan
	}

	public get followCount(): number {
		return this.followStore.followedCount
	}

	public get heading(): string {
		if (this.isGuest) return this.i18n.tr('followLimit.guestTitle')
		const plan = this.plan
		if (!plan) return ''
		const spec = tierSpec(plan.tier)
		return this.i18n.tr('followLimit.title', {
			plan: this.i18n.tr(`planName.${plan.tier}`),
			limit: spec.followLimit,
		})
	}

	public attached(): void {
		this.subscriptions = [
			this.ea.subscribe(FollowLimitReached, (message) => {
				void this.show(message.artist)
			}),
			// The shell hosts the sheet above every screen: a link in it (the
			// Terms, the 特商法 表記) leaves the screen it opened on, and the
			// sheet must not stay over the next one.
			// While a payment or tier change is in flight (a back gesture) it
			// stays, so the result still reaches it.
			this.routerEvents.subscribe('au:router:navigation-start', () => {
				if (this.open && !this.planBusy) this.close()
			}),
		]
	}

	public detaching(): void {
		for (const s of this.subscriptions) s.dispose()
		this.subscriptions = []
	}

	public async show(artist: Artist): Promise<void> {
		this.artist = artist
		this.atBiggest = this.plan?.tier === 'arena'
		this.open = true
		const screen = followScreen(window.location.pathname)
		if (this.isGuest) {
			this.reportShown('guest', screen)
			return
		}
		// Read the plan again: the refusal may come from a plan kept since a
		// payment that showed late or a change made on another device.
		try {
			await this.followPlan.refresh()
		} catch (err) {
			this.logger.warn('Reading the follow plan failed', { error: err })
			if (!this.plan) {
				if (this.artist === artist) this.close()
				this.failureSnack.show('followLimit.loadFailed', err)
				return
			}
		}
		// The tier as just read, which a payment elsewhere may have changed.
		if (this.plan) this.reportShown(tierProperty(this.plan.tier), screen)
		if (this.artist !== artist) return
		this.atBiggest = this.plan?.tier === 'arena'
		// At ARENA the plan list is gone, and with it any sheet it had open.
		if (this.atBiggest) {
			this.planSheet = null
			this.planBusy = false
		}
		if (this.followStore.isAtLimit()) return
		// The plan read now allows the follow: make it with the sheet still
		// open, then close the sheet if it is still this artist's and the fan
		// has not started a plan change in it.
		const following = this.followStore.follow(artist)
		this.pendingFollow = { artistId: artist.id, following }
		try {
			if ((await following) === 'superseded') return
		} catch (err) {
			// The server still counts the fan at the limit (follows made on
			// another device): keep offering the plans. Publishing the refusal
			// again would come back here and retry without end.
			if (err instanceof FollowLimitReachedError) return
			this.closeIfStill(artist)
			this.reportFailure(err, artist)
			return
		} finally {
			if (this.pendingFollow?.following === following) this.pendingFollow = null
		}
		this.closeIfStill(artist)
		this.announceFollowed(artist)
	}

	public close(): void {
		this.open = false
		this.artist = null
		this.planSheet = null
		this.planBusy = false
	}

	/** 整理する: My Artists, where the fan can unfollow. */
	public async tidy(): Promise<void> {
		this.close()
		await this.router.load('/my-artists')
	}

	public async signUp(): Promise<void> {
		await this.auth.signUp({
			uiLocales: currentLanguage(this.i18n),
			source: 'follow_limit_sheet',
		})
	}

	/** A bigger tier shows on the plan: follow the artist the fan tapped. */
	public async onPlanChanged(): Promise<void> {
		const artist = this.artist
		this.close()
		if (!artist) return
		// The follow made on open is still in flight: its result decides.
		// Success or a failure other than the limit is reported by show(); a
		// refusal at the limit was the server's answer before this plan
		// change, so the follow is made again below.
		const pending =
			this.pendingFollow?.artistId === artist.id
				? this.pendingFollow.following
				: null
		if (pending) {
			try {
				await pending
				return
			} catch (err) {
				if (!(err instanceof FollowLimitReachedError)) return
			}
		} else if (this.followStore.followedIds.has(artist.id)) {
			// Followed and announced by show() before this plan change ended.
			return
		}
		try {
			const outcome = await this.followStore.follow(artist)
			if (outcome === 'superseded') return
		} catch (err) {
			this.reportFailure(err, artist)
			return
		}
		this.announceFollowed(artist)
	}

	private reportShown(
		tier: ReturnType<typeof tierProperty> | 'guest',
		source: FollowScreen,
	): void {
		this.analytics.capture(Events.FollowLimitShown, { tier, source })
	}

	private closeIfStill(artist: Artist): void {
		if (this.artist === artist && !this.planSheet) this.close()
	}

	private reportFailure(err: unknown, artist: Artist): void {
		if (reportFollowRefusal(err, artist, this.ea, this.failureSnack)) return
		this.failureSnack.show('discovery.followFailed', err, {
			params: { name: artist.name },
		})
	}

	private announceFollowed(artist: Artist): void {
		this.ea.publish(new ArtistFollowedAfterUpgrade(artist))
		this.ea.publish(
			new Snack(
				this.i18n.tr('followLimit.followed', { artist: artist.name }),
				'info',
			),
		)
	}
}

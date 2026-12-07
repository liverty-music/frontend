import { I18N } from '@aurelia/i18n'
import { IRouter } from '@aurelia/router'
import { type IDisposable, IEventAggregator, ILogger, resolve } from 'aurelia'
import { Snack } from '../../../shared/ui/snack-bar/snack'
import type { Artist } from '../../entities/artist'
import { type FollowPlan, tierSpec } from '../../entities/follow-plan'
import { IAuthService } from '../../services/auth-service'
import { IFollowPlanStore } from '../../services/follow-plan-store'
import {
	ArtistFollowedAfterUpgrade,
	FollowLimitReached,
	reportFollowRefusal,
} from '../../services/follow-refusal'
import { IFollowStore } from '../../services/follow-store'
import { currentLanguage } from '../../util/change-locale'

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

	private readonly auth = resolve(IAuthService)
	private readonly followPlan = resolve(IFollowPlanStore)
	private readonly followStore = resolve(IFollowStore)
	private readonly ea = resolve(IEventAggregator)
	private readonly i18n = resolve(I18N)
	private readonly router = resolve(IRouter)
	private readonly logger = resolve(ILogger).scopeTo('FollowLimitSheet')
	private subscription: IDisposable | null = null

	public get isGuest(): boolean {
		return !this.auth.isAuthenticated
	}

	public get plan(): FollowPlan | undefined {
		return this.followPlan.plan
	}

	public get followCount(): number {
		return this.followStore.followedCount
	}

	/** At ARENA no bigger plan exists: only 整理する and 閉じる are offered. */
	public get atBiggest(): boolean {
		return this.plan?.tier === 'arena'
	}

	public get heading(): string {
		if (this.isGuest) return this.i18n.tr('followLimit.guestTitle')
		const plan = this.plan
		if (!plan) return ''
		const spec = tierSpec(plan.tier)
		return this.i18n.tr('followLimit.title', {
			tier: spec.label,
			limit: spec.followLimit,
		})
	}

	public attached(): void {
		this.subscription = this.ea.subscribe(FollowLimitReached, (message) => {
			void this.show(message.artist)
		})
	}

	public detaching(): void {
		this.subscription?.dispose()
		this.subscription = null
	}

	public async show(artist: Artist): Promise<void> {
		this.artist = artist
		this.open = true
		if (this.isGuest) return
		try {
			await this.followPlan.ensureLoaded()
		} catch (err) {
			this.logger.warn('Reading the follow plan failed', { error: err })
			this.close()
			this.ea.publish(new Snack(this.i18n.tr('plan.loadFailed'), 'error'))
		}
	}

	public close(): void {
		this.open = false
		this.artist = null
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
		try {
			await this.followStore.follow(artist)
		} catch (err) {
			if (reportFollowRefusal(err, artist, this.ea, this.i18n)) return
			this.ea.publish(
				new Snack(
					this.i18n.tr('discovery.followFailed', { name: artist.name }),
					'error',
				),
			)
			return
		}
		this.ea.publish(new ArtistFollowedAfterUpgrade(artist))
		this.ea.publish(
			new Snack(
				this.i18n.tr('followLimit.followed', { artist: artist.name }),
				'info',
			),
		)
	}
}

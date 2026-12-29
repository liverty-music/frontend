import { DI, IEventAggregator, ILogger, observable, resolve } from 'aurelia'

import {
	IFollowPlanRpcClient,
	type TierChange,
} from '../adapter/rpc/client/follow-plan-client'
import {
	type FollowPlan,
	type FollowPlanQuote,
	type FollowPlanTier,
	GUEST_FOLLOW_LIMIT,
	tierSpec,
} from '../entities/follow-plan'
import { IAuthService } from './auth-service'
import { SignedOut } from './events/signed-out'

export const IFollowPlanStore = DI.createInterface<IFollowPlanStore>(
	'IFollowPlanStore',
	(x) => x.singleton(FollowPlanStore),
)

export interface IFollowPlanStore extends FollowPlanStore {}

/** How often, and for how long, a paid plan is awaited after a payment. */
export const PLAN_POLL_INTERVAL_MS = 1000
export const PLAN_POLL_TIMEOUT_MS = 10_000
/** How long, and how often, a payment whose plan did not show in time is watched. */
export const PENDING_PAYMENT_WATCH_MS = 5 * 60_000
export const PENDING_PAYMENT_INTERVAL_MS = 5000

/**
 * Owner of the signed-in fan's FollowPlan (`FollowPlanService`). A guest has
 * no plan and the guest limit of 30. The tier stored on the server changes
 * only when the payment provider reports it, so after a payment the store
 * polls until the paid tier shows ({@link waitForTier}).
 */
export class FollowPlanStore {
	private readonly logger = resolve(ILogger).scopeTo('FollowPlanStore')
	private readonly rpc = resolve(IFollowPlanRpcClient)
	private readonly auth = resolve(IAuthService)
	private readonly ea = resolve(IEventAggregator)

	/** The signed-in fan's plan as last read; undefined until read. */
	@observable public plan: FollowPlan | undefined
	/** A payment went through and its paid tier has not shown on the plan yet. */
	public paymentPending = false
	private pendingToken: object | null = null

	private load: Promise<FollowPlan> | null = null

	public constructor() {
		this.ea.subscribe(SignedOut, () => {
			this.plan = undefined
			this.load = null
			this.paymentPending = false
			this.pendingToken = null
		})
	}

	/**
	 * How many artists the fan may follow: 30 for a guest, the tier's limit for
	 * a signed-in fan, or undefined while the plan has not been read (the
	 * server's check still applies then).
	 */
	public get followLimit(): number | undefined {
		if (!this.auth.isAuthenticated) return GUEST_FOLLOW_LIMIT
		return this.plan ? tierSpec(this.plan.tier).followLimit : undefined
	}

	/** The plan, read once per session; a failed read is retried by the next call. */
	public ensureLoaded(): Promise<FollowPlan> {
		this.load ??= this.refresh().catch((err: unknown) => {
			this.load = null
			throw err
		})
		return this.load
	}

	/** Read the plan again from the server. */
	public async refresh(signal?: AbortSignal): Promise<FollowPlan> {
		const plan = await this.rpc.get(signal)
		this.plan = plan
		return plan
	}

	/** Start paying for a tier; returns the payment confirmation secret. */
	public subscribe(tier: FollowPlanTier): Promise<string> {
		return this.rpc.subscribe(tier)
	}

	/** What moving to the bigger tier charges, now and next. */
	public previewTier(tier: FollowPlanTier): Promise<FollowPlanQuote> {
		return this.rpc.previewTier(tier)
	}

	/** Change a paid tier and keep the plan the server returns. */
	public async setTier(
		tier: FollowPlanTier,
		quoteTime?: Date,
	): Promise<TierChange> {
		const change = await this.rpc.setTier(tier, quoteTime)
		this.plan = change.plan
		return change
	}

	/** Store the picks and keep them on the plan shown. */
	public async setKeptArtists(artistIds: readonly string[]): Promise<void> {
		await this.rpc.setKeptArtists(artistIds)
		if (this.plan) this.plan = { ...this.plan, keptArtistIds: [...artistIds] }
	}

	public openBillingPage(): Promise<string> {
		return this.rpc.openBillingPage()
	}

	/**
	 * Poll the plan every second until it shows `tier` (any paid tier when
	 * `tier` is null), for up to 10 seconds. Returns the tier that showed, or
	 * null when none did in time.
	 */
	public async waitForTier(
		tier: FollowPlanTier | null,
		timeoutMs = PLAN_POLL_TIMEOUT_MS,
		intervalMs = PLAN_POLL_INTERVAL_MS,
	): Promise<FollowPlanTier | null> {
		const deadline = Date.now() + timeoutMs
		for (;;) {
			try {
				const plan = await this.refresh()
				if (tier ? plan.tier === tier : plan.tier !== 'liveHouse') {
					return plan.tier
				}
			} catch (err) {
				this.logger.warn('Reading the plan after a payment failed', {
					error: err,
				})
			}
			if (Date.now() + intervalMs > deadline) return null
			await new Promise((r) => setTimeout(r, intervalMs))
		}
	}

	/**
	 * After a payment went through, wait for its tier (any paid tier when
	 * `tier` is null: the server said the fan already pays, perhaps for the
	 * other tier): poll for up to 10 seconds, then keep reading the plan in
	 * the background for up to {@link PENDING_PAYMENT_WATCH_MS}. While waiting,
	 * {@link paymentPending} is true, so no plan list asks for a second payment
	 * for a plan already paid for. Returns the tier that showed within the 10
	 * seconds, or null.
	 */
	public async awaitPaidTier(
		tier: FollowPlanTier | null,
	): Promise<FollowPlanTier | null> {
		const token = {}
		this.pendingToken = token
		this.paymentPending = true
		const release = () => {
			if (this.pendingToken !== token) return
			this.pendingToken = null
			this.paymentPending = false
		}
		const shown = await this.waitForTier(tier)
		if (shown) {
			release()
			return shown
		}
		void this.waitForTier(
			tier,
			PENDING_PAYMENT_WATCH_MS,
			PENDING_PAYMENT_INTERVAL_MS,
		).finally(release)
		return null
	}
}

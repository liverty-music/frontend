import { DI, IEventAggregator, ILogger, observable, resolve } from 'aurelia'
import { IFollowPlanRpcClient } from '../adapter/rpc/client/follow-plan-client'
import {
	type FollowPlan,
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

	private load: Promise<FollowPlan> | null = null

	public constructor() {
		this.ea.subscribe(SignedOut, () => {
			this.plan = undefined
			this.load = null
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

	/** Change a paid tier and keep the plan the server returns. */
	public async setTier(tier: FollowPlanTier): Promise<FollowPlan> {
		const plan = await this.rpc.setTier(tier)
		this.plan = plan
		return plan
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
	 * Poll the plan every second until its tier is `tier`, for up to 10
	 * seconds. Returns whether the tier showed in time.
	 */
	public async waitForTier(
		tier: FollowPlanTier,
		timeoutMs = PLAN_POLL_TIMEOUT_MS,
	): Promise<boolean> {
		const deadline = Date.now() + timeoutMs
		for (;;) {
			try {
				const plan = await this.refresh()
				if (plan.tier === tier) return true
			} catch (err) {
				this.logger.warn('Reading the plan after a payment failed', {
					error: err,
				})
			}
			if (Date.now() + PLAN_POLL_INTERVAL_MS > deadline) return false
			await new Promise((r) => setTimeout(r, PLAN_POLL_INTERVAL_MS))
		}
	}
}

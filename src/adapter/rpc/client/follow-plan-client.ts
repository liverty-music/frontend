import { FollowPlanService } from '@buf/liverty-music_schema.bufbuild_es/liverty_music/rpc/follow_plan/v1/follow_plan_service_pb.js'
import { timestampDate, timestampFromDate } from '@bufbuild/protobuf/wkt'
import {
	type Client,
	Code,
	ConnectError,
	createClient,
} from '@connectrpc/connect'
import { DI, ILogger, resolve } from 'aurelia'

import { IAppConfig } from '../../../config/app-config'
import type {
	FollowPlan,
	FollowPlanQuote,
	FollowPlanTier,
} from '../../../entities/follow-plan'
import { IAuthService } from '../../../services/auth-service'
import { createTransport } from '../../../services/grpc-transport'
import { followPlanFrom, tierTo } from '../mapper/follow-plan-mapper'

export const IFollowPlanRpcClient = DI.createInterface<IFollowPlanRpcClient>(
	'IFollowPlanRpcClient',
	(x) => x.singleton(FollowPlanRpcClient),
)

export interface IFollowPlanRpcClient extends FollowPlanRpcClient {}

/**
 * Subscribe refused because the fan already pays (`FailedPrecondition`): the
 * plan is already HALL or ARENA, or the payment went through and the payment
 * provider's notice has not reached the server yet, so the plan still reads
 * LIVE HOUSE. Either way no new payment is asked for; the paid tier shows on
 * the plan.
 */
export class AlreadyPayingError extends Error {
	public constructor(cause: unknown) {
		super('the fan already pays for a plan', { cause })
		this.name = 'AlreadyPayingError'
	}
}

/** What SetTier answered. */
export interface TierChange {
	/** The stored plan afterwards. */
	readonly plan: FollowPlan
	/**
	 * Set when the saved card did not pay an upgrade (declined, or its issuer
	 * asks the fan to authenticate): the payment confirmation secret the fan
	 * completes the payment with. The plan stays at its tier until then.
	 */
	readonly paymentSecret?: string
}

/**
 * The quote an upgrade was confirmed with can no longer be used (`SetTier`
 * Aborted): it is over an hour old or the plan has renewed since. Nothing was
 * charged; the amounts are read again.
 */
export class QuoteExpiredError extends Error {
	public constructor(cause: unknown) {
		super('the quote can no longer be used', { cause })
		this.name = 'QuoteExpiredError'
	}
}

/**
 * Connect client for `FollowPlanService`: the signed-in fan's follow plan.
 * No request names the fan; auth is at the transport.
 */
export class FollowPlanRpcClient {
	private readonly logger = resolve(ILogger).scopeTo('FollowPlanRpcClient')
	private readonly client: Client<typeof FollowPlanService>

	public constructor() {
		const transport = createTransport(
			resolve(IAuthService),
			resolve(ILogger).scopeTo('Transport'),
			resolve(IAppConfig),
		)
		this.client = createClient(FollowPlanService, transport)
	}

	/** The caller's FollowPlan (a new LIVE HOUSE one when the fan never paid). */
	public async get(signal?: AbortSignal): Promise<FollowPlan> {
		const response = await this.client.get({}, { signal })
		return followPlanFrom(response.followPlan)
	}

	/**
	 * Start paying for HALL or ARENA; returns the payment confirmation secret
	 * the Payment Element confirms. A fan who already pays (the notice of a
	 * payment may still be on its way) is an {@link AlreadyPayingError}.
	 */
	public async subscribe(tier: FollowPlanTier): Promise<string> {
		let response: Awaited<ReturnType<typeof this.client.subscribe>>
		try {
			response = await this.client.subscribe({ tier: tierTo(tier) })
		} catch (err) {
			if (err instanceof ConnectError && err.code === Code.FailedPrecondition) {
				this.logger.info('Subscribe refused: already paying', { tier })
				throw new AlreadyPayingError(err)
			}
			throw err
		}
		const secret = response.paymentConfirmationSecret?.value
		if (!secret) throw new Error('Subscribe returned no payment secret')
		return secret
	}

	/** What moving the caller to the bigger tier charges, now and next. */
	public async previewTier(tier: FollowPlanTier): Promise<FollowPlanQuote> {
		const { quote } = await this.client.previewTier({ tier: tierTo(tier) })
		if (!quote?.quoteTime || !quote.nextChargeTime) {
			throw new Error('PreviewTier returned no complete quote')
		}
		return {
			chargeAmountYen: Number(quote.chargeAmount),
			nextChargeAmountYen: Number(quote.nextChargeAmount),
			nextChargeTime: timestampDate(quote.nextChargeTime),
			quoteTime: timestampDate(quote.quoteTime),
		}
	}

	/**
	 * Move a paying fan to another tier. `quoteTime`, from the quote the fan
	 * confirmed, makes an upgrade charge what was shown; a quote too old to use
	 * is a {@link QuoteExpiredError}.
	 */
	public async setTier(
		tier: FollowPlanTier,
		quoteTime?: Date,
	): Promise<TierChange> {
		try {
			const response = await this.client.setTier({
				tier: tierTo(tier),
				quoteTime: quoteTime && timestampFromDate(quoteTime),
			})
			return {
				plan: followPlanFrom(response.followPlan),
				paymentSecret: response.paymentConfirmationSecret?.value,
			}
		} catch (err) {
			if (err instanceof ConnectError && err.code === Code.Aborted) {
				this.logger.info('SetTier refused: the quote expired', { tier })
				throw new QuoteExpiredError(err)
			}
			throw err
		}
	}

	/** Store the artists to keep when the limit drops. */
	public async setKeptArtists(artistIds: readonly string[]): Promise<void> {
		await this.client.setKeptArtists({
			artistIds: artistIds.map((value) => ({ value })),
		})
	}

	/** A link to the payment provider's billing page for the caller. */
	public async openBillingPage(): Promise<string> {
		const response = await this.client.openBillingPage({})
		const url = response.url?.value
		if (!url) throw new Error('OpenBillingPage returned no link')
		return url
	}
}

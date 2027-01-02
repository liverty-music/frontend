import type { FollowedArtist, Hype } from './follow'

/**
 * The plan a fan holds, which sets how many artists the fan may follow. Named
 * after the size of a live venue, from smallest to biggest.
 */
export type FollowPlanTier = 'liveHouse' | 'hall' | 'arena'

/** Whether the payment provider collected the latest charge of the plan. */
export type FollowPlanStatus = 'active' | 'paymentFailed'

/** One row of the tier table: what a tier is called, allows and costs. */
export interface FollowPlanTierSpec {
	readonly tier: FollowPlanTier
	/** The name the fan sees, the same in every language. */
	readonly label: string
	/** How many artists a fan on this tier may follow. */
	readonly followLimit: number
	/** The monthly price in JPY, consumption tax included; 0 for free. */
	readonly monthlyPriceYen: number
}

/**
 * The tier table (OpenSpec `components/entity/follow-plan`, "Each tier has a
 * follow limit and a monthly price"), from smallest to biggest. The backend
 * holds the same table and refuses to start when the payment provider's prices
 * differ from it; a unit test pins these numbers to the spec.
 */
export const FOLLOW_PLAN_TIERS: readonly FollowPlanTierSpec[] = [
	{
		tier: 'liveHouse',
		label: 'LIVE HOUSE',
		followLimit: 30,
		monthlyPriceYen: 0,
	},
	{ tier: 'hall', label: 'HALL', followLimit: 50, monthlyPriceYen: 300 },
	{ tier: 'arena', label: 'ARENA', followLimit: 100, monthlyPriceYen: 700 },
]

/** A guest cannot pay, so a guest follows at most as many as LIVE HOUSE allows. */
export const GUEST_FOLLOW_LIMIT = 30

/** A fan newly follows at most this many artists a day (JST). */
export const DAILY_FOLLOW_CAP = 50

/** The tier table's row for a tier. */
export function tierSpec(tier: FollowPlanTier): FollowPlanTierSpec {
	const spec = FOLLOW_PLAN_TIERS.find((t) => t.tier === tier)
	if (!spec) throw new Error(`unknown follow plan tier: ${tier}`)
	return spec
}

/** The position of a tier from smallest (0) to biggest. */
export function tierRank(tier: FollowPlanTier): number {
	return FOLLOW_PLAN_TIERS.findIndex((t) => t.tier === tier)
}

/** The plan a fan holds, as the fan's app sees it (no provider ids). */
export interface FollowPlan {
	readonly tier: FollowPlanTier
	readonly status: FollowPlanStatus
	/** The smaller tier the plan moves to when the period ends, if scheduled. */
	readonly nextTier?: FollowPlanTier
	/** When the current paid period ends; absent at LIVE HOUSE. */
	readonly periodEndTime?: Date
	/** The artists the fan chose to keep when the limit drops. */
	readonly keptArtistIds: readonly string[]
	/**
	 * Whether the fan can open the billing page: once the fan has started
	 * paying, and still after the paid plan ends.
	 */
	readonly billingPageAvailable: boolean
}

/** The plan of a fan who never paid. */
export function newFollowPlan(): FollowPlan {
	return {
		tier: 'liveHouse',
		status: 'active',
		keptArtistIds: [],
		billingPageAvailable: false,
	}
}

const HYPE_ORDER: readonly Hype[] = ['away', 'nearby', 'home', 'watch']

/**
 * The follows kept under a limit, by the FollowPlan rule "Follows kept under a
 * lower limit": the picks first, then the others, each group from the highest
 * hype level. Within a hype level the follows keep the order they are given
 * in (the server breaks those ties by follow time, which the app does not
 * have; the picker only preselects with this, the server applies its own).
 */
export function keptFollows(
	follows: readonly FollowedArtist[],
	picks: readonly string[],
	limit: number,
): FollowedArtist[] {
	const picked = new Set(picks)
	const ranked = follows
		.map((follow, index) => ({ follow, index }))
		.sort((a, b) => {
			const pa = picked.has(a.follow.artist.id) ? 0 : 1
			const pb = picked.has(b.follow.artist.id) ? 0 : 1
			return (
				pa - pb ||
				HYPE_ORDER.indexOf(a.follow.hype) - HYPE_ORDER.indexOf(b.follow.hype) ||
				a.index - b.index
			)
		})
	return ranked.slice(0, limit).map((r) => r.follow)
}

/**
 * What moving to a bigger tier costs, as the server quotes it. The app never
 * computes these: the payment provider prorates to the second and moves a
 * difference below its minimum charge to the next renewal.
 */
export interface FollowPlanQuote {
	/** Charged to the saved card at once, in yen, tax included. */
	readonly chargeAmountYen: number
	/** What the renewal at the end of the current period charges. */
	readonly nextChargeAmountYen: number
	/**
	 * When that renewal charges it. The plan's `periodEndTime` follows a
	 * renewal late, so an amount of the quote is never shown next to it.
	 */
	readonly nextChargeTime: Date
	/** The moment the amounts are for; passed back so they are what is charged. */
	readonly quoteTime: Date
}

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

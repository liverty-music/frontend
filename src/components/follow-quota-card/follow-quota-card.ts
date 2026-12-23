import { I18N } from '@aurelia/i18n'
import { bindable, INode, resolve } from 'aurelia'

import { type FollowPlanTier, tierSpec } from '../../entities/follow-plan'

/**
 * How many more artists the fan may follow under the plan: a ring of the
 * share in use, the count, the plan's limit and a way to the Plan screen.
 * Dispatches `plan-requested` when the fan asks to see the plans.
 */
export class FollowQuotaCard {
	/** The fan's plan. */
	@bindable public tier: FollowPlanTier = 'liveHouse'

	/** How many more artists the fan may follow; 0 at or over the limit. */
	@bindable public remaining = 0

	private readonly i18n = resolve(I18N)
	private readonly element = resolve(INode) as HTMLElement

	public get limit(): number {
		return tierSpec(this.tier).followLimit
	}

	/** The plan's name as a first-time reader understands it. */
	public get planName(): string {
		return this.i18n.tr(`planName.${this.tier}`)
	}

	/** The share of the limit in use, which fills the ring. */
	public get usedPercent(): number {
		return ((this.limit - this.remaining) / this.limit) * 100
	}

	/** At the limit with a bigger plan to move to. */
	public get suggestsUpgrade(): boolean {
		return this.remaining === 0 && this.tier !== 'arena'
	}

	public requestPlan(): void {
		this.element.dispatchEvent(
			new CustomEvent('plan-requested', { bubbles: true }),
		)
	}
}

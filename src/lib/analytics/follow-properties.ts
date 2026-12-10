import type { FollowPlanTier } from '../../entities/follow-plan'
import { pathOf } from '../../route-specs'
import type {
	AnalyticsFollowTier,
	FollowScreen,
} from '../../services/analytics-events'

/** The screen a follow, or the follow limit, happened on. */
export function followScreen(pathname: string): FollowScreen {
	if (pathname === `/${pathOf('discovery')}`) return 'discovery'
	const concert = new RegExp(`^/${pathOf('concert').replace(':id', '[^/]+')}$`)
	return concert.test(pathname) ? 'concert_page' : 'other'
}

const TIERS: Record<FollowPlanTier, AnalyticsFollowTier> = {
	liveHouse: 'live_house',
	hall: 'hall',
	arena: 'arena',
}

/** A FollowPlan tier as events name it. */
export function tierProperty(tier: FollowPlanTier): AnalyticsFollowTier {
	return TIERS[tier]
}

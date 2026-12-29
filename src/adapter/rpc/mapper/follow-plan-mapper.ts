import {
	type FollowPlan as ProtoFollowPlan,
	FollowPlanStatus as ProtoFollowPlanStatus,
	FollowPlanTier as ProtoFollowPlanTier,
} from '@buf/liverty-music_schema.bufbuild_es/liverty_music/entity/v1/follow_plan_pb.js'
import { timestampDate } from '@bufbuild/protobuf/wkt'

import {
	type FollowPlan,
	type FollowPlanTier,
	newFollowPlan,
} from '../../../entities/follow-plan'

/** The tier of a proto value, or undefined for UNSPECIFIED. */
export function tierFrom(
	proto: ProtoFollowPlanTier | undefined,
): FollowPlanTier | undefined {
	switch (proto) {
		case ProtoFollowPlanTier.LIVE_HOUSE:
			return 'liveHouse'
		case ProtoFollowPlanTier.HALL:
			return 'hall'
		case ProtoFollowPlanTier.ARENA:
			return 'arena'
		default:
			return undefined
	}
}

export function tierTo(tier: FollowPlanTier): ProtoFollowPlanTier {
	switch (tier) {
		case 'liveHouse':
			return ProtoFollowPlanTier.LIVE_HOUSE
		case 'hall':
			return ProtoFollowPlanTier.HALL
		case 'arena':
			return ProtoFollowPlanTier.ARENA
	}
}

/** The fan's FollowPlan; a missing message is the plan of a fan who never paid. */
export function followPlanFrom(proto: ProtoFollowPlan | undefined): FollowPlan {
	if (!proto) return newFollowPlan()
	return {
		tier: tierFrom(proto.tier) ?? 'liveHouse',
		status:
			proto.status === ProtoFollowPlanStatus.PAYMENT_FAILED
				? 'paymentFailed'
				: 'active',
		nextTier: tierFrom(proto.nextTier),
		periodEndTime: proto.periodEndTime
			? timestampDate(proto.periodEndTime)
			: undefined,
		keptArtistIds: proto.keptArtistIds.map((id) => id.value),
		billingPageAvailable: proto.billingPageAvailable,
	}
}

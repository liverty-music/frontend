// @vitest-environment node

import {
	FollowPlanSchema,
	FollowPlanStatus,
	FollowPlanTier,
} from '@buf/liverty-music_schema.bufbuild_es/liverty_music/entity/v1/follow_plan_pb.js'
import { create } from '@bufbuild/protobuf'
import { describe, expect, it } from 'vitest'

import { followPlanFrom } from '../../../../src/adapter/rpc/mapper/follow-plan-mapper'

describe('followPlanFrom', () => {
	it('keeps the billing page of a fan back on LIVE HOUSE', () => {
		const proto = create(FollowPlanSchema, {
			tier: FollowPlanTier.LIVE_HOUSE,
			status: FollowPlanStatus.ACTIVE,
			billingPageAvailable: true,
		})

		expect(followPlanFrom(proto)).toMatchObject({
			tier: 'liveHouse',
			billingPageAvailable: true,
		})
	})

	it('has no billing page without a plan', () => {
		expect(followPlanFrom(undefined).billingPageAvailable).toBe(false)
	})
})

// @vitest-environment node

import { EventSchema } from '@buf/liverty-music_schema.bufbuild_es/liverty_music/entity/v1/event_pb.js'
import { PublishState } from '@buf/liverty-music_schema.bufbuild_es/liverty_music/entity/v1/series_pb.js'
import { create } from '@bufbuild/protobuf'
import { describe, expect, it } from 'vitest'

import { isCancelled } from '../../../../src/adapter/rpc/mapper/concert-mapper'

describe('isCancelled', () => {
	it.each([
		[PublishState.UNSPECIFIED, false],
		[PublishState.DRAFT, false],
		[PublishState.PUBLISHED, false],
		[PublishState.CANCELLED, true],
	])('of publish state %s is %s', (publishState, want) => {
		expect(isCancelled(create(EventSchema, { publishState }))).toBe(want)
	})
})

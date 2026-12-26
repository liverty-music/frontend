import { EventSchema } from '@buf/liverty-music_schema.bufbuild_es/liverty_music/entity/v1/event_pb.js'
import { create } from '@bufbuild/protobuf'
import { describe, expect, it } from 'vitest'

import { admissionWindowOf } from '../../../organizer/event/reception-tab/admission-window'
import { timeOfDayInit } from '../../../shared/lib/zoned-time/proto'

function event(
	start?: [number, number],
	doors?: [number, number],
	zone = 'Asia/Tokyo',
) {
	const time = (t: [number, number]) => ({
		value: timeOfDayInit({ hour: t[0], minute: t[1] }),
	})
	return create(EventSchema, {
		localDate: { value: { year: 2026, month: 11, day: 20 } },
		venue: { timeZone: { value: zone } },
		...(start ? { startTime: time(start) } : {}),
		...(doors ? { openTime: time(doors) } : {}),
	})
}

describe('admissionWindowOf', () => {
	// @spec components/infrastructure/organizer/web/route/event "Admission window of an event with an open time"
	it('opens 3 hours before the start, whatever the open time, and closes at 04:00 the next day', () => {
		const w = admissionWindowOf(event([19, 0], [18, 0]))
		// 16:00 JST is 07:00 UTC; 04:00 JST on 21 November is 19:00 UTC on the 20th.
		expect(w?.open.toISOString()).toBe('2026-11-20T07:00:00.000Z')
		expect(w?.close.toISOString()).toBe('2026-11-20T19:00:00.000Z')
		expect(w?.zone).toBe('Asia/Tokyo')
	})

	it('reads the window in the venue zone, not Japan time', () => {
		const w = admissionWindowOf(event([19, 30], [18, 30], 'Europe/London'))
		// 19:30 London (UTC+0 in November): opens 16:30 UTC, closes 04:00 UTC on the 21st.
		expect(w?.open.toISOString()).toBe('2026-11-20T16:30:00.000Z')
		expect(w?.close.toISOString()).toBe('2026-11-21T04:00:00.000Z')
		expect(w?.closeAt).toEqual({ at: w?.close, zone: 'Europe/London' })
	})

	it('has no window without a start time', () => {
		expect(admissionWindowOf(event(undefined, [17, 30]))).toBeNull()
	})
})

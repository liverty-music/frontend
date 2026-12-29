import { describe, expect, it } from 'vitest'

import { resaleDeadline } from './resale-listing'

/** An instant at the given Japan-time hour on a 2026-11 day. */
function jst(day: number, hour: number): Date {
	return new Date(Date.UTC(2026, 10, day, hour - 9))
}

describe('resaleDeadline', () => {
	// @spec components/entity/resale-listing "Event without an open time"
	it('is 4 hours before an afternoon start', () => {
		expect(resaleDeadline(jst(10, 14))).toEqual(jst(10, 10))
	})

	// @spec components/entity/resale-listing "Event with an open time"
	it('is 4 hours before an evening start, past the 12:00 draw', () => {
		expect(resaleDeadline(jst(10, 19))).toEqual(jst(10, 15))
	})

	// @spec components/entity/resale-listing "Start shortly after midnight"
	it('can fall on the day before the event', () => {
		expect(resaleDeadline(jst(10, 2))).toEqual(jst(9, 22))
	})
})

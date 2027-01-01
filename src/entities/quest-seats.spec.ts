import { describe, expect, it } from 'vitest'

import type { QuestKind } from './quest'
import {
	type DateLanes,
	type Lane,
	LANES,
	replacementSeat,
	type Seat,
	SEAT_DISTANCE,
	seatQuests,
} from './quest-seats'

const SPEC = 'components/infrastructure/fan/web/global/quest-ticket'

const day = (i: number) => `2027-01-${String(i + 1).padStart(2, '0')}`

function dates(
	count: number,
	empty: (i: number) => readonly Lane[] = () => LANES,
) {
	return Array.from({ length: count }, (_, i): DateLanes => ({
		dateKey: day(i),
		empty: empty(i),
	}))
}

const THREE: QuestKind[] = ['follow', 'sign-up', 'hype']

function seat(
	list: DateLanes[],
	kinds: QuestKind[] = THREE,
	held = new Map<QuestKind, Seat>(),
	random = Math.random,
) {
	return seatQuests({ dates: list, kinds, held, blocked: [], random })
}

const indexes = (seats: Map<QuestKind, Seat>) =>
	[...seats.values()].map((s) => Number(s.dateKey.slice(-2)) - 1)

describe('quest ticket seats', () => {
	it(`@spec ${SPEC} "Three of five"`, () => {
		const seats = seat(dates(20), [
			'follow',
			'sign-up',
			'hype',
			'share-tier-list',
			'share-lineup',
		])

		expect([...seats.keys()]).toEqual(['follow', 'sign-up', 'hype'])
	})

	it(`@spec ${SPEC} "A lane with a concert"`, () => {
		// Only the away lane is empty.
		const seats = seat(dates(20, () => ['away']))

		expect([...seats.values()].map((s) => s.lane)).toEqual([
			'away',
			'away',
			'away',
		])
	})

	it.each([0, 0.5, 0.999])(
		'puts them at least 4 dates apart, the first in the first two dates (random %s)',
		(value) => {
			const [first, second, third] = indexes(
				seat(dates(20), THREE, new Map(), () => value),
			)

			expect(first).toBeLessThan(2)
			expect(second - first).toBeGreaterThanOrEqual(SEAT_DISTANCE)
			expect(third - second).toBeGreaterThanOrEqual(SEAT_DISTANCE)
			// No further than it has to be, so they are met early.
			expect([second - first, third - second]).toEqual([4, 4])
		},
	)

	it('takes the earliest later date when the stretch has no empty lane', () => {
		const seats = seat(
			dates(20, (i) => (i === 0 || i === 12 ? ['home'] : [])),
			['follow', 'sign-up'],
		)

		expect(indexes(seats)).toEqual([0, 12])
	})

	it(`@spec ${SPEC} "Few dates"`, () => {
		expect(seat(dates(4)).size).toBe(1)
	})

	it(`@spec ${SPEC} "Same place after leaving"`, () => {
		const first = seat(dates(20))

		expect(seat(dates(20), THREE, first, () => 0.999)).toEqual(first)
	})

	it('moves a ticket whose lane got a concert to the nearest empty one', () => {
		const held = new Map<QuestKind, Seat>([
			['follow', { dateKey: day(1), lane: 'home' }],
			['sign-up', { dateKey: day(7), lane: 'home' }],
		])
		const list = dates(20, (i) => (i === 7 ? [] : LANES))

		const seats = seat(list, ['follow', 'sign-up'], held)

		expect(seats.get('follow')).toEqual(held.get('follow'))
		expect(indexes(seats)).toEqual([1, 8])
	})

	it('leaves a declined lane empty', () => {
		const blocked = [{ dateKey: day(0), lane: 'home' as const }]
		const seats = seatQuests({
			dates: dates(1, () => ['home']),
			kinds: ['hype'],
			held: new Map(),
			blocked,
		})

		expect(seats.size).toBe(0)
	})

	it(`@spec ${SPEC} "Next in line"`, () => {
		const freed: Seat = { dateKey: day(8), lane: 'home' }
		const others: Seat[] = [{ dateKey: day(0), lane: 'home' }]

		// Another lane of the same date is the nearest.
		expect(replacementSeat(dates(20), freed, others, [])).toEqual({
			dateKey: day(8),
			lane: 'near',
		})
	})

	it('takes the freed lane when no other is far enough', () => {
		const freed: Seat = { dateKey: day(4), lane: 'away' }
		const others: Seat[] = [{ dateKey: day(0), lane: 'home' }]

		expect(
			replacementSeat(
				dates(5, (i) => (i === 4 ? ['away'] : LANES)),
				freed,
				others,
				[],
			),
		).toEqual(freed)
	})
})

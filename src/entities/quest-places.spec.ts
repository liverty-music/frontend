import { describe, expect, it } from 'vitest'

import {
	type DateLanes,
	type Lane,
	LANES,
	type Place,
	PLACE_DISTANCE,
	placeTickets,
	replacementPlace,
} from './quest-places'

const SPEC = 'components/infrastructure/fan/web/global/quest-ticket'

const day = (i: number) => `2027-01-${String(i + 1).padStart(2, '0')}`

/** Dates whose concerts are one in every lane but the `empty` ones. */
function dates(
	count: number,
	empty: (i: number) => readonly Lane[] = () => LANES,
) {
	return Array.from({ length: count }, (_, i): DateLanes => ({
		dateKey: day(i),
		concerts: Object.fromEntries(
			LANES.map((lane) => [lane, empty(i).includes(lane) ? 0 : 1]),
		),
	}))
}

function place(
	list: DateLanes[],
	held: readonly Place[] = [],
	blocked: readonly Place[] = [],
	random = Math.random,
) {
	return placeTickets({ dates: list, held, blocked, random })
}

const indexes = (places: readonly Place[]) =>
	places.map((p) => Number(p.dateKey.slice(-2)) - 1)

describe('quest ticket places', () => {
	it.each([0, 0.5, 0.999])(
		`@spec ${SPEC} "Spread down the list" (random %s)`,
		(value) => {
			const places = place(dates(20), [], [], () => value)

			expect(indexes(places)).toEqual([0, PLACE_DISTANCE, 2 * PLACE_DISTANCE])
		},
	)

	it(`@spec ${SPEC} "A lane with a concert"`, () => {
		// Only the away lane is empty.
		const places = place(dates(20, () => ['away']))

		expect(places.map((p) => p.lane)).toEqual(['away', 'away', 'away'])
	})

	it(`@spec ${SPEC} "The Timetable opens"`, () => {
		// The first date has no empty lane, the ones after it have.
		const places = place(dates(20, (i) => (i === 0 ? [] : LANES)))

		expect(indexes(places)[0]).toBe(0)
	})

	it(`@spec ${SPEC} "Every lane of the first date holds a concert"`, () => {
		const [first, ...others] = dates(20)
		const busy = {
			dateKey: first.dateKey,
			concerts: { home: 2, near: 1, away: 2 },
		}

		expect(place([busy, ...others])[0]).toEqual({
			dateKey: day(0),
			lane: 'near',
		})
	})

	it('takes the earliest later date when a date has no empty lane', () => {
		const places = place(
			dates(20, (i) => (i === 0 || i === 12 ? ['home'] : [])),
		)

		expect(indexes(places)).toEqual([0, 12])
	})

	it(`@spec ${SPEC} "Few dates"`, () => {
		expect(indexes(place(dates(4)))).toEqual([0])
	})

	it(`@spec ${SPEC} "Same place after leaving"`, () => {
		const first = place(dates(20))

		expect(place(dates(20), first, [], () => 0.999)).toEqual(first)
	})

	it('moves a place whose lane got a concert', () => {
		const held: Place[] = [
			{ dateKey: day(0), lane: 'near' },
			{ dateKey: day(7), lane: 'home' },
		]

		const places = place(
			dates(20, (i) => (i === 7 ? [] : LANES)),
			held,
		)

		expect(places[0]).toEqual(held[0])
		expect(indexes(places)).toEqual([0, 4, 8])
	})

	it('moves the first place off the concerts once its date has an empty lane', () => {
		const places = place(
			dates(20, (i) => (i === 0 ? ['away'] : LANES)),
			[{ dateKey: day(0), lane: 'home' }],
		)

		expect(places[0]).toEqual({ dateKey: day(0), lane: 'away' })
	})

	it('moves the first place to the new first date', () => {
		const held = place(dates(20))

		const places = place(dates(20).slice(1), held)

		expect(places[0].dateKey).toBe(day(1))
		// The place too close to the new first one moves; the other stays.
		expect(indexes(places)).toEqual([1, 8, 12])
	})

	it('leaves a declined lane empty', () => {
		const blocked = [{ dateKey: day(0), lane: 'home' as const }]

		expect(
			place(
				dates(1, () => ['home']),
				[],
				blocked,
			).map((p) => p.lane),
		).not.toContain('home')
	})

	it(`@spec ${SPEC} "Next in line"`, () => {
		const freed: Place = { dateKey: day(8), lane: 'home' }
		const others: Place[] = [{ dateKey: day(0), lane: 'home' }]

		// Another lane of the same date is the nearest.
		expect(replacementPlace(dates(20), freed, others, [])).toEqual({
			dateKey: day(8),
			lane: 'near',
		})
	})

	it('keeps the replacement of the first ticket on the first date', () => {
		const list = dates(20, (i) => (i === 0 ? [] : LANES))
		const freed: Place = { dateKey: day(0), lane: 'home' }

		expect(
			replacementPlace(list, freed, [{ dateKey: day(4), lane: 'home' }], []),
		).toEqual(freed)
	})

	it('takes the freed lane when no other is far enough', () => {
		const freed: Place = { dateKey: day(4), lane: 'away' }
		const others: Place[] = [{ dateKey: day(0), lane: 'home' }]

		expect(
			replacementPlace(
				dates(5, (i) => (i === 4 ? ['away'] : LANES)),
				freed,
				others,
				[],
			),
		).toEqual(freed)
	})
})

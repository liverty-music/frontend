import { describe, expect, it } from 'vitest'

import type {
	Concert,
	DateGroup,
	JourneyStatus,
} from '../../../entities/concert'
import type { Hype } from '../../../entities/follow'
import { lineupYear, liveLineup, pickCandidates } from './live-lineup'

const SPEC = 'components/infrastructure/fan/web/route/timetable'
/** 20 December 2026 in Japan. */
const DECEMBER = new Date('2026-12-20T12:00:00+09:00')

function concert(
	id: string,
	date: [year: number, month: number, day: number],
	...performers: [id: string, name: string][]
): Concert {
	return {
		id,
		date: new Date(date[0], date[1] - 1, date[2]),
		timeZone: 'Asia/Tokyo',
		venueName: `Venue ${id}`,
		performers: performers.map(([pid, name]) => ({ id: pid, name })),
	} as Concert
}

function timetable(...concerts: Concert[]): DateGroup[] {
	return concerts.map(
		(c) => ({ home: [c], nearby: [], away: [] }) as unknown as DateGroup,
	)
}

const follows = new Map<string, Hype>([
	['ado', 'nearby'],
	['vaundy', 'away'],
	['sumika', 'watch'],
])

describe('the concerts of the live lineup', () => {
	it(`@spec ${SPEC} "Ticket Journey decides what is drawn"`, () => {
		const lineup = liveLineup(
			timetable(
				concert('paid', [2027, 1, 30], ['vaundy', 'Vaundy']),
				concert('tracking', [2027, 3, 14], ['ado', 'Ado']),
				concert('lost', [2027, 4, 1], ['ado', 'Ado']),
				concert('none', [2027, 5, 1], ['ado', 'Ado']),
			),
			new Map<string, JourneyStatus>([
				['paid', 'paid'],
				['tracking', 'tracking'],
				['lost', 'lost'],
			]),
			follows,
			DECEMBER,
		)

		expect(lineup.concerts.map((c) => [c.venue, c.paid])).toEqual([
			['Venue paid', true],
			['Venue tracking', false],
		])
		expect(lineup.more).toBe(0)
	})

	it('draws Applied and Unpaid in outline, and Watch as Home', () => {
		const lineup = liveLineup(
			timetable(
				concert('applied', [2027, 1, 30], ['sumika', 'sumika']),
				concert('unpaid', [2027, 3, 14], ['ado', 'Ado']),
			),
			new Map<string, JourneyStatus>([
				['applied', 'applied'],
				['unpaid', 'unpaid'],
			]),
			follows,
			DECEMBER,
		)

		expect(lineup.concerts.map((c) => [c.artist, c.level, c.paid])).toEqual([
			['sumika', 'home', false],
			['Ado', 'nearby', false],
		])
	})

	it(`@spec ${SPEC} "Several artists play one concert"`, () => {
		const lineup = liveLineup(
			timetable(
				concert(
					'both',
					[2027, 1, 30],
					['guest', 'Not Followed'],
					['ado', 'Ado'],
					['vaundy', 'Vaundy'],
				),
			),
			new Map<string, JourneyStatus>([['both', 'paid']]),
			follows,
			DECEMBER,
		)

		expect(lineup.concerts.map((c) => [c.artist, c.level])).toEqual([
			['Vaundy', 'away'],
		])
	})

	it('takes the earliest in display order among equal hype levels', () => {
		const lineup = liveLineup(
			timetable(concert('c', [2027, 1, 30], ['b', 'B'], ['a', 'A'])),
			new Map<string, JourneyStatus>([['c', 'paid']]),
			new Map<string, Hype>([
				['a', 'home'],
				['b', 'home'],
			]),
			DECEMBER,
		)

		expect(lineup.concerts[0].artist).toBe('B')
	})

	it(`@spec ${SPEC} "This year's concerts in December"`, () => {
		const lineup = liveLineup(
			timetable(
				concert('this-year', [2026, 12, 28], ['ado', 'Ado']),
				concert('next-year', [2027, 2, 20], ['ado', 'Ado']),
			),
			new Map<string, JourneyStatus>([
				['this-year', 'paid'],
				['next-year', 'paid'],
			]),
			follows,
			DECEMBER,
		)

		expect(lineup.year).toBe(2027)
		expect(lineup.concerts.map((c) => c.venue)).toEqual(['Venue next-year'])
	})

	it('leaves out a concert whose date has passed', () => {
		const lineup = liveLineup(
			timetable(
				concert('past', [2027, 5, 1], ['ado', 'Ado']),
				concert('today', [2027, 6, 1], ['ado', 'Ado']),
			),
			new Map<string, JourneyStatus>([
				['past', 'paid'],
				['today', 'paid'],
			]),
			follows,
			new Date('2027-06-01T12:00:00+09:00'),
		)

		expect(lineup.concerts.map((c) => c.venue)).toEqual(['Venue today'])
	})

	it.each([
		['2026-11-30T23:59:00+09:00', 2026],
		['2026-12-01T00:00:00+09:00', 2027],
		['2026-12-31T23:59:00+09:00', 2027],
		['2027-01-01T00:00:00+09:00', 2027],
	])('the year of %s in Japan is %i', (now, year) => {
		expect(lineupYear(new Date(now))).toBe(year)
	})

	it(`@spec ${SPEC} "More concerts than fit"`, () => {
		const all = Array.from({ length: 20 }, (_, i) =>
			concert(`c${i}`, [2027, 1, i + 1], ['ado', 'Ado']),
		)
		const lineup = liveLineup(
			timetable(...all),
			// The last five are Paid: they go first although they are latest.
			new Map<string, JourneyStatus>(
				all.map((c, i) => [c.id, i < 15 ? 'tracking' : 'paid']),
			),
			follows,
			DECEMBER,
		)

		expect(lineup.concerts.map((c) => c.day)).toEqual([
			16, 17, 18, 19, 20, 1, 2, 3, 4, 5, 6, 7,
		])
		expect(lineup.more).toBe(8)
	})
})

describe('the concerts offered on the picking screen', () => {
	it(`@spec ${SPEC} "One concert of each artist first"`, () => {
		const matched = (c: Concert): Concert => ({ ...c, matched: true })
		const offered = pickCandidates(
			timetable(
				matched(concert('ado-1', [2027, 5, 1], ['ado', 'Ado'])),
				matched(concert('ado-2', [2027, 5, 2], ['ado', 'Ado'])),
				matched(concert('vaundy-3', [2027, 5, 3], ['vaundy', 'Vaundy'])),
			),
			new Map<string, JourneyStatus>(),
			follows,
			DECEMBER,
		)

		expect(offered.map((c) => c.concert.id)).toEqual([
			'ado-1',
			'vaundy-3',
			'ado-2',
		])
	})
})

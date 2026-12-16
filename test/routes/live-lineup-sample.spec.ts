import { describe, expect, it } from 'vitest'
import type { Concert, DateGroup } from '../../src/entities/concert'
import type { Hype } from '../../src/entities/follow'
import { sampleConcert } from '../../src/routes/timetable/share/live-lineup'

const SPEC = 'components/infrastructure/fan/web/route/timetable'

const NOW = new Date('2026-12-16T12:00:00+09:00')
const FOLLOWS = new Map<string, Hype>([['followed', 'nearby']])

function concert(id: string, date: Date, performer = 'followed'): Concert {
	return {
		id,
		date,
		timeZone: 'Asia/Tokyo',
		performers: [{ id: performer, name: performer }],
	} as unknown as Concert
}

const groups = (...concerts: Concert[]) =>
	[{ home: concerts, nearby: [], away: [] }] as unknown as DateGroup[]

describe('the concert the empty live lineup preview shows marking with', () => {
	it(`@spec ${SPEC} "Sample of adding one"`, () => {
		const found = sampleConcert(
			groups(
				concert('this-year', new Date(2026, 11, 28)),
				concert('later', new Date(2027, 4, 5)),
				concert('not-followed', new Date(2027, 0, 2), 'other'),
				concert('next', new Date(2027, 0, 23)),
			),
			FOLLOWS,
			NOW,
		)

		expect(found?.id).toBe('next')
	})

	// Tapping one opens the Concert page, which has no notification button.
	it('passes over a first-party concert', () => {
		const firstParty = {
			...concert('first-party', new Date(2027, 0, 2)),
			isFirstParty: true,
		}

		const found = sampleConcert(
			groups(firstParty, concert('next', new Date(2027, 0, 23))),
			FOLLOWS,
			NOW,
		)

		expect(found?.id).toBe('next')
	})

	it('is none when no concert of the year has a followed performer', () => {
		expect(
			sampleConcert(
				groups(concert('this-year', new Date(2026, 11, 28))),
				FOLLOWS,
				NOW,
			),
		).toBeUndefined()
	})
})

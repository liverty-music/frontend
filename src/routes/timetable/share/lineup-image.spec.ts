import { beforeAll, describe, expect, it, vi } from 'vitest'

import { recordingCanvas } from '../../../../test/helpers/recording-canvas'
import { defineStageTokens } from '../../../../test/helpers/stage-tokens'
import { artistColor } from '../../../adapter/view/artist-colors'
import type {
	Concert,
	DateGroup,
	JourneyStatus,
} from '../../../entities/concert'
import type { Hype } from '../../../entities/follow'
import {
	drawPoster,
	drawTimetableGrid,
	gridLayout,
	type LineupImageText,
	posterLayout,
} from './lineup-image'
import { type LineupConcert, type LiveLineup, liveLineup } from './live-lineup'

const SPEC = 'components/infrastructure/fan/web/route/timetable'

const TEXT: LineupImageText = {
	title: ['参戦', '予定'],
	chasing: 'チケット狙い中',
	more: (count) => `ほか ${count} 公演`,
}

function concert(
	artist: string,
	month: number,
	over: Partial<LineupConcert> = {},
): LineupConcert {
	return {
		artist,
		hue: 100,
		level: 'away',
		paid: true,
		month,
		day: 1,
		venue: `Venue ${artist}`,
		...over,
	}
}

function draw(painter: typeof drawPoster, concerts: LineupConcert[], more = 0) {
	const { ctx, written } = recordingCanvas()
	const lineup: LiveLineup = { year: 2027, concerts, more }
	painter(ctx, { lineup, text: TEXT })
	return written
}

beforeAll(defineStageTokens)

describe('the colours of an artist', () => {
	it('@spec components/infrastructure/fan/web/global/design-tokens "One artist, one set of colours"', () => {
		const { ctx } = recordingCanvas()
		const stops: string[] = []
		ctx.createLinearGradient = () =>
			({
				addColorStop: (_: number, color: string) => stops.push(color),
			}) as unknown as CanvasGradient

		drawTimetableGrid(ctx, {
			lineup: { year: 2027, concerts: [concert('Vaundy', 5)], more: 0 },
			text: TEXT,
		})

		// The live lineup image fills the card from the table the screens read.
		expect(stops).toEqual(
			expect.arrayContaining([
				artistColor('card-fill-from', 100),
				artistColor('card-fill-to', 100),
			]),
		)
	})
})

describe('festival timetable', () => {
	it(`@spec ${SPEC} "The column does not tell where the fan lives"`, () => {
		// The fan lives in Tokyo: Timetable lists the Tokyo concert in HOME.
		const tokyo = {
			id: 'c1',
			date: new Date(2027, 4, 8),
			timeZone: 'Asia/Tokyo',
			venueName: '東京ドーム',
			locationLabel: '東京',
			performers: [{ id: 'a1', name: 'Vaundy' }],
			lane: 'home',
		} as Concert
		const lineup = liveLineup(
			[{ home: [tokyo], nearby: [], away: [] } as unknown as DateGroup],
			new Map<string, JourneyStatus>([['c1', 'paid']]),
			new Map<string, Hype>([['a1', 'away']]),
			new Date('2027-01-10T12:00:00+09:00'),
		)

		const [row] = gridLayout(lineup.concerts).months
		expect(row.cards.map((c) => c.column)).toEqual([0])
		const written = draw(drawTimetableGrid, lineup.concerts)
		const stage = written.find((w) => w.text === 'AWAY STAGE')
		const name = written.find((w) => w.text === 'VAUNDY')
		// Under the AWAY STAGE heading, which spans 148 px each side of its middle.
		expect(name?.x).toBeGreaterThan((stage?.x ?? 0) - 148)
		expect(name?.x).toBeLessThan((stage?.x ?? 0) + 148)
	})

	it(`@spec ${SPEC} "A full year"`, () => {
		const concerts = Array.from({ length: 12 }, (_, i) =>
			concert(`A${i}`, i + 1, {
				level: (['away', 'nearby', 'home'] as const)[i % 3],
			}),
		)

		const { months, factor } = gridLayout(concerts)
		expect(months.map((m) => m.month)).toEqual([
			1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12,
		])
		const written = draw(drawTimetableGrid, concerts)
		expect(written.map((w) => w.text)).toEqual(
			expect.arrayContaining(
				'JAN FEB MAR APR MAY JUN JUL AUG SEP OCT NOV DEC'.split(' '),
			),
		)
		// Rows follow each other without overlapping, inside the area.
		for (const [i, row] of months.slice(1).entries()) {
			expect(row.y - months[i].y).toBeCloseTo(114 * factor)
		}
		expect((months.at(-1)?.y ?? 0) + 104 * factor).toBeLessThanOrEqual(1310)
		// Within a card the name stands above the date line without touching it.
		for (const { concert: c, y } of months.flatMap((m) => m.cards)) {
			const name = written.find((w) => w.text === c.artist)
			const date = written.find((w) => w.text.endsWith(c.venue))
			expect((date?.y ?? 0) - (date?.px ?? 0)).toBeGreaterThanOrEqual(
				name?.y ?? 0,
			)
			expect(date?.y).toBeLessThan(y + 104 * factor)
		}
	})

	it(`@spec ${SPEC} "One month in one column"`, () => {
		const concerts = [3, 1, 2].map((day) => concert(`Day${day}`, 5, { day }))

		const { months } = gridLayout(concerts)
		expect(months).toHaveLength(1)
		expect(months[0].month).toBe(5)
		expect(months[0].cards.map((c) => [c.column, c.concert.day])).toEqual([
			[0, 1],
			[0, 2],
			[0, 3],
		])
		const tops = months[0].cards.map((c) => c.y)
		expect(tops).toEqual([446, 560, 674])
	})

	it('says how many concerts it leaves out', () => {
		const written = draw(drawTimetableGrid, [concert('A', 1)], 8)
		expect(written.map((w) => w.text)).toContain('ほか 8 公演')
	})
})

describe('festival poster', () => {
	const lines = (concerts: LineupConcert[]) =>
		posterLayout(concerts).lines.map((l) => l.acts.map((a) => a.artist))

	it('gives each AWAY artist a line and pairs NEARBY with HOME', () => {
		expect(
			lines([
				concert('Home', 1, { level: 'home' }),
				concert('Near', 2, { level: 'nearby' }),
				concert('Away', 3),
				concert('Away2', 4),
				concert('Away3', 5),
				concert('Away4', 6),
			]),
		).toEqual([['Away'], ['Away2'], ['Away3'], ['Away4'], ['Near', 'Home']])
	})

	it('draws a name larger the higher the hype level', () => {
		const written = draw(drawPoster, [
			concert('AWAY', 1),
			concert('NEAR', 2, { level: 'nearby' }),
			concert('HOME', 3, { level: 'home' }),
		])
		const px = (name: string) => written.find((w) => w.text === name)?.px ?? 0
		expect(px('AWAY')).toBeGreaterThan(px('NEAR'))
		expect(px('NEAR')).toBeGreaterThan(px('HOME'))
	})

	it('names an artist once with a line for each concert', () => {
		const written = draw(drawPoster, [
			concert('Vaundy', 1, { venue: 'First' }),
			concert('Vaundy', 3, { venue: 'Second' }),
		]).map((w) => w.text)

		expect(written.filter((t) => t === 'VAUNDY')).toHaveLength(1)
		expect(written.filter((t) => /First|Second/.test(t))).toHaveLength(2)
	})

	it('puts the concerts still chased in the band, three to a line', () => {
		const concerts = [
			concert('Paid', 1),
			...Array.from({ length: 4 }, (_, i) =>
				concert(`C${i}`, i + 2, { paid: false }),
			),
		]
		const { band } = posterLayout(concerts)

		expect(band?.lines.map((l) => l.length)).toEqual([3, 1])
		expect(draw(drawPoster, concerts).map((w) => w.text)).toContain(
			'チケット狙い中',
		)
	})

	// The poster without a Paid concert, as route/timetable "The live lineup images" states.
	it('makes the line-up of the concerts still chased when none is paid', () => {
		const concerts = [1, 2, 3].map((month) =>
			concert(`C${month}`, month, { paid: false }),
		)

		expect(lines(concerts)).toEqual([['C1'], ['C2'], ['C3']])
		expect(posterLayout(concerts).band).toBeUndefined()
		expect(draw(drawPoster, concerts).map((w) => w.text)).toContain(
			'チケット狙い中',
		)
	})

	// @spec components/infrastructure/fan/web/route/timetable "Every concert has one style"
	it('draws the names of the concerts still chased as it draws the paid ones', () => {
		const concerts = [
			concert('P', 1, { level: 'nearby' }),
			concert('C1', 2, { paid: false, level: 'nearby' }),
			concert('C2', 3, { paid: false, level: 'nearby' }),
			concert('C3', 4, { paid: false, level: 'nearby' }),
			concert('C4', 5, { paid: false, level: 'nearby' }),
		]

		const names = draw(drawPoster, concerts).filter((w) =>
			/^(P|C\d)$/.test(w.text),
		)

		expect(names).toHaveLength(5)
		for (const name of names) {
			expect(name.outline).toBe(false)
			expect(name.glow).toBe(40)
		}
	})

	// @spec components/infrastructure/fan/web/route/timetable "Every concert has one style"
	it('draws a card of a concert still chased as one of a paid concert', () => {
		const { ctx } = recordingCanvas()
		const dashes = vi.fn()
		ctx.setLineDash = dashes
		const lineup: LiveLineup = {
			year: 2027,
			concerts: [concert('A', 1, { paid: false })],
			more: 0,
		}

		drawTimetableGrid(ctx, { lineup, text: TEXT })

		expect(dashes).not.toHaveBeenCalled()
	})

	// @spec components/infrastructure/fan/web/route/timetable "A poster of few artists fills its area"
	it('puts each of a few artists on a line of its own and grows them to fill the area', () => {
		const concerts = [1, 2, 3].map((month) =>
			concert(`C${month}`, month, { level: 'nearby' }),
		)

		const layout = posterLayout(concerts)
		const names = draw(drawPoster, concerts).filter((w) => /^C\d$/.test(w.text))

		expect(layout.lines.map((l) => l.acts.length)).toEqual([1, 1, 1])
		expect(layout.factor).toBeGreaterThan(1)
		expect(layout.factor).toBeLessThanOrEqual(2.4)
		// Larger than the Nearby size, in one column down the middle.
		for (const name of names) {
			expect(name.px).toBeGreaterThan(70)
			expect(name.x).toBe(540)
		}
		// The three lines fill most of the area, and end above the crowd.
		const last = layout.lines.at(-1)?.baseline ?? 0
		const first = layout.lines[0].baseline
		expect(last - first).toBeGreaterThan(300)
		expect(last).toBeLessThan(1130)
	})

	it('keeps the chasing label clear of the first name of a few artists', () => {
		const concerts = ['星野源', 'あいみょん', '緑黄色社会'].map((name, i) =>
			concert(name, i + 1, { paid: false, level: 'nearby' }),
		)

		const first = draw(drawPoster, concerts).find((w) => w.text === '星野源')

		// The label ends at y 381; the name's glyphs rise about one font size
		// above their baseline.
		expect((first?.y ?? 0) - (first?.px ?? 0)).toBeGreaterThanOrEqual(381)
	})

	it('never shrinks the names of four artists below the sizes of five', () => {
		const four = Array.from({ length: 4 }, (_, i) => concert(`A${i}`, i + 1))
		const five = [...four, concert('A4', 5)]

		expect(posterLayout(four).factor).toBeGreaterThanOrEqual(
			posterLayout(five).factor,
		)
	})

	it('keeps the sample layout for five or more artists', () => {
		const concerts = Array.from({ length: 6 }, (_, i) =>
			concert(`A${i}`, i + 1, { level: i < 3 ? 'away' : 'nearby' }),
		)

		const layout = posterLayout(concerts)

		expect(layout.factor).toBeLessThanOrEqual(1)
		expect(layout.lines.map((l) => l.acts.length)).toEqual([1, 1, 1, 2, 1])
	})

	it('draws no band when every ticket is paid', () => {
		expect(posterLayout([concert('A', 1)]).band).toBeUndefined()
		expect(
			draw(drawPoster, [concert('A', 1)]).map((w) => w.text),
		).not.toContain('チケット狙い中')
	})

	it.each([
		['all AWAY', () => ({})],
		['each with a long list', (i: number) => ({ paid: i % 2 === 0 })],
		['all chased', () => ({ paid: false })],
	])('keeps 12 concerts, %s, in its area without overlap', (_, over) => {
		const concerts = Array.from({ length: 12 }, (_, i) =>
			concert(`A${i}`, i + 1, over(i)),
		)
		const written = draw(drawPoster, concerts)
		// Every name and date line, top to bottom in each column.
		const body = written.filter((w) => /^A\d+$|Venue A/.test(w.text))
		const columns = Map.groupBy(body, (w) => w.x)
		for (const column of columns.values()) {
			const sorted = column.sort((a, b) => a.y - b.y)
			for (const [i, below] of sorted.slice(1).entries()) {
				// A line's glyphs reach about 0.8 of its size above its baseline.
				expect(below.y - below.px * 0.8).toBeGreaterThanOrEqual(sorted[i].y)
			}
		}
		for (const w of body) {
			expect(w.y - w.px * 0.8).toBeGreaterThanOrEqual(320)
			expect(w.y).toBeLessThanOrEqual(1288)
		}
	})
})

// @spec components/infrastructure/fan/web/global/share-preview "Private details"
describe('what the images say of the fan', () => {
	it.each([
		['poster', drawPoster],
		['timetable', drawTimetableGrid],
	])('the %s writes nothing but artists, dates and venues', (_, painter) => {
		// A signed-in fan's concert, with everything the app knows around it.
		const paid = {
			id: 'c1',
			date: new Date(2027, 0, 30),
			timeZone: 'Asia/Tokyo',
			venueName: 'さいたまスーパーアリーナ',
			locationLabel: '埼玉',
			title: 'Tour Title',
			startTime: '18:00',
			purchasedTicketCount: 2,
			performers: [{ id: 'a1', name: 'Vaundy' }],
			lane: 'home',
		} as Concert
		const lineup = liveLineup(
			[{ home: [paid], nearby: [], away: [] } as unknown as DateGroup],
			new Map<string, JourneyStatus>([['c1', 'paid']]),
			new Map<string, Hype>([['a1', 'away']]),
			new Date('2027-01-10T12:00:00+09:00'),
		)

		const written = draw(painter, lineup.concerts).map((w) => w.text)

		const allowed =
			/^(LIVERTY MUSIC|2027|参戦|予定|(AWAY|NEARBY|HOME) STAGE|JAN|VAUNDY|1\/30 SAT {1,2}さいたまスーパーアリーナ)$/
		expect(written.filter((text) => !allowed.test(text))).toEqual([])
	})
})

// @spec components/infrastructure/fan/web/global/share-preview "Fan with a display name"
// @spec components/infrastructure/fan/web/global/share-preview "No display name"
describe('the display name on the live lineup images', () => {
	const lineup: LiveLineup = {
		year: 2027,
		concerts: [concert('Vaundy', 5)],
		more: 0,
	}

	it.each([
		['poster', drawPoster],
		['timetable', drawTimetableGrid],
	])('the %s shows it once, on the line of the app name', (_, painter) => {
		const { ctx, written } = recordingCanvas()

		painter(ctx, { lineup, displayName: 'りん', text: TEXT })

		const brand = written.find((w) => w.text === 'LIVERTY MUSIC')
		const names = written.filter((w) => w.text === 'りん')
		expect(names).toHaveLength(1)
		expect(names[0].y).toBe(brand?.y)
	})

	it.each([
		['poster', drawPoster],
		['timetable', drawTimetableGrid],
	])('the %s has nothing else on that line without one', (_, painter) => {
		const written = draw(painter, lineup.concerts)

		const brand = written.find((w) => w.text === 'LIVERTY MUSIC')
		expect(written.filter((w) => w.y === brand?.y)).toEqual([brand])
	})
})

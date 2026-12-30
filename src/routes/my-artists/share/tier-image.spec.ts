import { beforeAll, describe, expect, it } from 'vitest'

import { recordingCanvas } from '../../../../test/helpers/recording-canvas'
import { defineStageTokens } from '../../../../test/helpers/stage-tokens'
import { artistColor } from '../../../adapter/view/artist-colors'
import type { Hype } from '../../../entities/follow'
import {
	drawTierImage,
	measureNames,
	TIER_ARTIST_LIMIT,
	type TierImageArtist,
	type TierImageText,
	tierLayout as layoutOf,
} from './tier-image'

const SPEC = 'components/infrastructure/fan/web/route/my-artists'

const TEXT: TierImageText = {
	title: ['好きなアーティストのためなら', 'どこまで行く?'],
	captions: {
		away: '全国どこでも',
		nearby: '周辺まで',
		home: 'HOMEエリアなら',
	},
	more: (count) => `ほか ${count} 組`,
}

const artist = (name: string, hype: Hype): TierImageArtist => ({
	name,
	hype,
	hue: 100,
})
const many = (count: number, hype: Hype, prefix = 'A') =>
	Array.from({ length: count }, (_, i) => artist(`${prefix}${i}`, hype))

function draw(artists: TierImageArtist[], displayName?: string) {
	const { ctx, written } = recordingCanvas()
	drawTierImage(ctx, { artists, displayName, text: TEXT })
	return written
}

beforeAll(defineStageTokens)

/** The layout, measured as the recording canvas measures: 0.6 of the size per character. */
const tierLayout = (artists: TierImageArtist[]) =>
	layoutOf(artists, measureNames(recordingCanvas().ctx))
const names = (written: { text: string }[]) => written.map((w) => w.text)

describe('tier list image', () => {
	it(`@spec ${SPEC} "Rows follow the Tier view"`, () => {
		const artists = [
			artist('Vaundy', 'away'),
			artist('King Gnu', 'nearby'),
			artist('sumika', 'home'),
			artist('Ado', 'watch'),
		]
		const { rows } = tierLayout(artists)

		expect(rows.map((r) => [r.level, r.artists.map((a) => a.name)])).toEqual([
			['away', ['Vaundy']],
			['nearby', ['King Gnu']],
			['home', ['sumika']],
		])
		const written = names(draw(artists))
		expect(written).toContain('VAUNDY')
		expect(written).not.toContain('ADO')
	})

	it(`@spec ${SPEC} "More artists than fit"`, () => {
		const artists = many(34, 'nearby')
		const { rows, more } = tierLayout(artists)

		expect(rows[1].artists).toHaveLength(TIER_ARTIST_LIMIT)
		expect(more).toBe(4)
		expect(names(draw(artists))).toContain('ほか 4 組')
	})

	it('takes the shown artists from AWAY first, then NEARBY, then HOME', () => {
		const { rows, more } = tierLayout([
			...many(10, 'home', 'H'),
			...many(20, 'nearby', 'N'),
			...many(15, 'away', 'W'),
		])

		expect(rows.map((r) => r.artists.length)).toEqual([15, 15, 0])
		expect(more).toBe(15)
	})

	it(`@spec ${SPEC} "Cards follow their names"`, () => {
		const { rows, cardHeight } = tierLayout([
			artist('Ado', 'nearby'),
			artist('ずっと真夜中でいいのに。', 'nearby'),
		])
		const [ado, zutomayo] = rows[1].cards

		expect(zutomayo.width).toBeGreaterThan(ado.width)
		// Every card is as tall as the others, and the cards keep the Tier view's order.
		expect(cardHeight).toBeGreaterThan(0)
		expect(ado.x).toBeLessThan(zutomayo.x)
		expect(ado.y).toBe(zutomayo.y)
	})

	it('places the cards onto further lines when the next does not fit', () => {
		const { rows } = tierLayout(many(20, 'nearby'))
		const lines = new Set(rows[1].cards.map((c) => c.y))

		expect(lines.size).toBeGreaterThan(1)
		const row = rows[1]
		for (const line of lines) {
			const ofLine = row.cards.filter((c) => c.y === line)
			for (const [i, card] of ofLine.entries()) {
				if (i > 0) {
					expect(card.x).toBeGreaterThanOrEqual(
						ofLine[i - 1].x + ofLine[i - 1].width,
					)
				}
				expect(card.x + card.width).toBeLessThanOrEqual(1080 - 44)
			}
		}
	})

	it('keeps the rows equal while every name fits', () => {
		const { rows } = tierLayout([
			...many(5, 'away'),
			...many(5, 'nearby'),
			...many(5, 'home'),
		])

		expect(rows.map((r) => r.height)).toEqual([288, 288, 288])
	})

	it('lets a crowded row take height from the others', () => {
		const { rows } = tierLayout([
			...many(28, 'away'),
			...many(1, 'nearby'),
			...many(1, 'home'),
		])
		const [away, nearby, home] = rows.map((r) => r.height)

		expect(away).toBeGreaterThan(288)
		expect(nearby).toBe(home)
		expect(away + nearby + home).toBeCloseTo(864)
	})

	it.each([
		[30, 0, 0],
		[28, 1, 1],
		[15, 15, 0],
		[10, 10, 10],
		[19, 10, 1],
	])(
		'draws every name no smaller than 24px and inside its row with %i, %i and %i artists',
		(away, nearby, home) => {
			const artists = [
				...many(away, 'away', 'W'),
				...many(nearby, 'nearby', 'N'),
				...many(home, 'home', 'H'),
			]
			const { rows, nameSize, cardHeight } = tierLayout(artists)

			expect(nameSize).toBeGreaterThanOrEqual(24)
			for (const row of rows) {
				for (const card of row.cards) {
					expect(card.y + cardHeight).toBeLessThanOrEqual(row.y + row.height)
				}
			}
			const drawn = draw(artists).filter((w) => /^[WNH]\d/.test(w.text))
			expect(new Set(names(drawn)).size).toBe(artists.length)
			expect(Math.min(...drawn.map((w) => w.px))).toBeGreaterThanOrEqual(24)
		},
	)

	it('keeps 30 names of eight letters inside the three rows', () => {
		const artists = Array.from({ length: 30 }, (_, i) =>
			artist(`ARTIST${String(i).padStart(2, '0')}`, 'nearby'),
		)
		const { rows } = tierLayout(artists)

		expect(rows[2].y + rows[2].height).toBe(1256)
	})

	it('cuts a name too wide for its row with …, at 24px at the least', () => {
		const long = 'A'.repeat(80)
		const { rows } = tierLayout([artist(long, 'away'), ...many(20, 'away')])
		const cut = rows[0].cards[0]

		expect(cut.text.endsWith('…')).toBe(true)
		expect(cut.width).toBeLessThanOrEqual(1080 - 88 - 36)
		const written = draw([artist(long, 'away'), ...many(20, 'away')])
		const drawn = written.find((w) => w.text.startsWith('AAAA'))
		expect(drawn?.px).toBeGreaterThanOrEqual(24)
	})

	it('draws the names in white with the halo, on the card fill', () => {
		const written = draw([artist('Vaundy', 'away')]).filter(
			(w) => w.text === 'VAUNDY',
		)

		// Two tight passes, one soft pass and the fill.
		expect(written).toHaveLength(4)
	})

	it(`@spec components/infrastructure/fan/web/global/design-tokens "Images use the same colours"`, () => {
		const { ctx } = recordingCanvas()
		const stops: string[] = []
		const halos: string[] = []
		const names: string[] = []
		ctx.createLinearGradient = () =>
			({
				addColorStop: (_: number, color: string) => stops.push(color),
			}) as unknown as CanvasGradient
		const fillText = ctx.fillText.bind(ctx)
		ctx.fillText = (text: string, x: number, y: number) => {
			if (text === 'VAUNDY') {
				halos.push(String(ctx.shadowColor))
				names.push(String(ctx.fillStyle))
			}
			fillText(text, x, y)
		}

		drawTierImage(ctx, { artists: [artist('Vaundy', 'away')], text: TEXT })

		// The card fill the Tier view draws, from the same table.
		expect(stops).toEqual(
			expect.arrayContaining([
				artistColor('card-fill-from', 100),
				artistColor('card-fill-to', 100),
			]),
		)
		expect(halos).toContain(artistColor('halo', 100))
		// The name is white, over its halo.
		expect(names.at(-1)).toBe('white')
	})

	it(`@spec ${SPEC} "Nothing below the rows"`, () => {
		const artists = [
			...many(3, 'away', 'W'),
			...many(3, 'nearby', 'N'),
			...many(2, 'home', 'H'),
		]
		const written = names(draw(artists))

		expect(written).toEqual(
			expect.arrayContaining(['好きなアーティストのためなら', 'どこまで行く?']),
		)
		expect(written.filter((t) => /#|liverty-music|君は/.test(t))).toEqual([])
		const home = tierLayout(artists).rows[2]
		expect(home.y + home.height).toBe(1256)
	})
})

describe('the display name on the tier list image', () => {
	const PREVIEW = 'components/infrastructure/fan/web/global/share-preview'
	const artists = [artist('Vaundy', 'away')]

	it(`@spec ${PREVIEW} "Fan with a display name"`, () => {
		const written = draw(artists, 'りん')

		const brand = written.find((w) => w.text === 'LIVERTY MUSIC')
		const names = written.filter((w) => w.text === 'りん')
		expect(names).toHaveLength(1)
		expect(names[0].y).toBe(brand?.y)
	})

	it(`@spec ${PREVIEW} "No display name"`, () => {
		const written = draw(artists)

		const brand = written.find((w) => w.text === 'LIVERTY MUSIC')
		expect(written.filter((w) => w.y === brand?.y)).toEqual([brand])
		expect(written.map((w) => w.text)).not.toContain('')
	})

	it(`@spec ${PREVIEW} "Twenty wide characters"`, () => {
		const written = draw(artists, 'あ'.repeat(20))

		const brand = written.find((w) => w.text === 'LIVERTY MUSIC')
		const name = written.find((w) => w.text.startsWith('あ'))
		if (!brand || !name) throw new Error('no line')
		// The name ends at the right margin; its start clears the app's name.
		const width = [...name.text].length * name.px * 0.6
		expect(name.x).toBe(1080 - 60)
		expect(name.x - width).toBeGreaterThan(
			brand.x + brand.text.length * brand.px * 0.6,
		)
		expect(name.px).toBeGreaterThanOrEqual(24)
	})

	it('cuts a name that does not fit at the smallest size with …', () => {
		const written = draw(artists, 'W'.repeat(60))

		const name = written.find((w) => w.text.startsWith('W'))
		expect(name?.text).toMatch(/^W+…$/)
		expect(name?.px).toBe(24)
	})
})

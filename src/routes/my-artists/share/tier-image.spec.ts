import { beforeAll, describe, expect, it, vi } from 'vitest'
import { recordingCanvas } from '../../../../test/helpers/recording-canvas'
import { defineStageTokens } from '../../../../test/helpers/stage-tokens'
import type { Hype } from '../../../entities/follow'
import {
	drawTierImage,
	TIER_ARTIST_LIMIT,
	type TierImageArtist,
	type TierImageText,
	tierLayout,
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

function draw(artists: TierImageArtist[]) {
	const { ctx, written } = recordingCanvas()
	drawTierImage(ctx, { artists, text: TEXT })
	return written
}

beforeAll(defineStageTokens)

describe('tier list image', () => {
	it(`@spec ${SPEC} "Rows follow the hype levels"`, () => {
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
		const written = draw(artists).map((w) => w.text)
		expect(written).toContain('VAUNDY')
		expect(written).not.toContain('ADO')
	})

	it(`@spec ${SPEC} "More artists than fit"`, () => {
		const artists = many(34, 'nearby')
		const { rows, more } = tierLayout(artists)

		expect(rows[1].artists).toHaveLength(TIER_ARTIST_LIMIT)
		expect(more).toBe(4)
		expect(draw(artists).map((w) => w.text)).toContain('ほか 4 組')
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

	it(`@spec ${SPEC} "A lone card is not stretched"`, () => {
		const widths = (artists: TierImageArtist[]): number[] => {
			const { ctx } = recordingCanvas()
			const roundRect = vi.fn()
			ctx.roundRect = roundRect
			drawTierImage(ctx, { artists, text: TEXT })
			// Every box but the three rows' is a card.
			return roundRect.mock.calls.map((c) => c[2]).filter((w) => w < 500)
		}

		const lone = widths(many(1, 'nearby'))
		const pair = widths(many(2, 'nearby'))

		expect(new Set(lone)).toEqual(new Set(pair))
	})

	it('keeps the rows equal while every name fits', () => {
		const { rows } = tierLayout([
			...many(10, 'away'),
			...many(10, 'nearby'),
			...many(10, 'home'),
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
		'draws no name under 24px with %i, %i and %i artists',
		(away, nearby, home) => {
			const names = [
				...many(away, 'away', 'W'),
				...many(nearby, 'nearby', 'N'),
				...many(home, 'home', 'H'),
			]
			const drawn = draw(names).filter((w) => /^[WNH]\d/.test(w.text))

			expect(drawn).toHaveLength(names.length)
			expect(Math.min(...drawn.map((w) => w.px))).toBeGreaterThanOrEqual(24)
		},
	)

	it('cuts a name too wide at 24px', () => {
		const long = 'A'.repeat(80)
		const written = draw([artist(long, 'away'), ...many(20, 'away')])
		const cut = written.find((w) => w.text.startsWith('AAAA'))

		expect(cut?.text.endsWith('…')).toBe(true)
		expect(cut?.px).toBe(24)
	})

	it(`@spec ${SPEC} "Nothing below the rows"`, () => {
		const artists = [
			...many(3, 'away', 'W'),
			...many(3, 'nearby', 'N'),
			...many(2, 'home', 'H'),
		]
		const written = draw(artists).map((w) => w.text)

		expect(written).toEqual(
			expect.arrayContaining(['好きなアーティストのためなら', 'どこまで行く?']),
		)
		expect(written.filter((t) => /#|liverty-music|君は/.test(t))).toEqual([])
		const home = tierLayout(artists).rows[2]
		expect(home.y + home.height).toBe(1256)
	})
})

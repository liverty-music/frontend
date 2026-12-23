import { describe, expect, it } from 'vitest'

import { OPENING_FILMS, type OpeningFilm } from './opening-film'
import {
	countTap,
	filmEnd,
	filmFill,
	type FrameOptions,
	openingFrame,
	REST_PERIOD,
	Word,
} from './opening-films'
import { layOutStage } from './opening-stage'
import { righteousMeter } from './righteous-meter.fixture'

const SCREENS = [
	['a PC', 1280, 720],
	['a phone', 390, 780],
] as const

const stageOf = (film: OpeningFilm, width = 1280, height = 720) =>
	layOutStage(width, height, filmFill(film), righteousMeter)

const frameOf = (
	film: OpeningFilm,
	t: number,
	options?: FrameOptions,
	size: readonly [number, number] = [1280, 720],
) => openingFrame(film, t, stageOf(film, ...size), options)

/** What the letters on the screen spell, line by line, left to right. */
const shown = (
	film: OpeningFilm,
	t: number,
	size: readonly [number, number],
): string[] => {
	const [width, height] = size
	const words = new Map<string, { glyph: string; x: number }[]>()
	for (const l of frameOf(film, t, {}, size).letters) {
		const inView =
			l.x > 0 &&
			l.x < width &&
			l.y > 0 &&
			l.y < height &&
			(l.dropLines ?? 0) < 0.9
		if (!inView) continue
		const word =
			l.word === Word.music ? 'MUSIC' : l.word === Word.times ? '×' : 'NAME'
		words.set(word, [...(words.get(word) ?? []), l])
	}
	return [...words].map(([, letters]) =>
		letters
			.toSorted((a, b) => a.x - b.x)
			// Signal lays the letters both words have over each other.
			.filter(
				(l, i, all) =>
					i === 0 ||
					l.glyph !== all[i - 1].glyph ||
					Math.abs(l.x - all[i - 1].x) > 1,
			)
			.map((l) => l.glyph)
			.join(''),
	)
}

const times = (until: number): number[] =>
	Array.from({ length: Math.round(until * 60) }, (_, i) => i / 60)

describe.each(OPENING_FILMS)('the opening film %s', (film) => {
	// @spec components/infrastructure/fan/web/route/welcome "The name is built from Live and Liberty"
	it.each(SCREENS)(
		'shows LIVE and LIBERTY, then LIVERTY, then LIVERTY MUSIC on %s',
		(_, width, height) => {
			const size = [width, height] as const
			const stage = stageOf(film, width, height)
			const live = new Set<string>()
			const liberty = new Set<string>()
			let complete: number | null = null
			for (const t of times(4)) {
				const { letters, hit } = frameOf(film, t, {}, size)
				const inView = letters.filter(
					(l) => l.x > 0 && l.x < width && l.y > 0 && l.y < height,
				)
				if (hit === 0) {
					for (const l of inView) {
						if (l.word === Word.live) live.add(l.glyph)
						if (l.word === Word.liberty) liberty.add(l.glyph)
					}
					// MUSIC joins only once the two words have met.
					expect(letters.some((l) => l.word === Word.music)).toBe(false)
				}
				const inPlace = [...stage.liverty, ...stage.music].every((to) =>
					letters.some(
						(l) =>
							l.glyph === to.glyph &&
							Math.hypot(l.x - to.x, l.y - to.y) < stage.livertySize * 0.1 &&
							Math.abs(l.size / to.size - 1) < 0.1,
					),
				)
				if (inPlace) complete ??= t
				else complete = null
			}
			expect([...'LIVE'].every((glyph) => live.has(glyph))).toBe(true)
			// In Cross the two words share one I, which belongs to LIVE.
			if (film === 'cross') liberty.add('I')
			expect([...'LIBERTY'].every((glyph) => liberty.has(glyph))).toBe(true)
			expect(complete).not.toBeNull()
			expect(complete!).toBeLessThanOrEqual(filmEnd(film) + 0.2)
			expect(filmEnd(film)).toBeLessThan(4)
			// The words met before MUSIC came.
			const met = shown(film, filmEnd(film), size)
			expect(met).toContain('LIVERTY')
			expect(met).toContain('MUSIC')
			// Nothing but the name is left.
			expect(frameOf(film, 4, {}, size).letters).toHaveLength(12)
		},
	)

	it('gives the same picture for the same time', () => {
		expect(frameOf(film, 1.37)).toEqual(frameOf(film, 1.37))
	})

	it('bleeds while the name comes together and again at rest', () => {
		const most = Math.max(
			...times(filmEnd(film)).map((t) => frameOf(film, t).bleed),
		)
		expect(most).toBeGreaterThan(0.8)
		const rest = filmEnd(film) + 1
		const atRest = times(REST_PERIOD).map((t) => frameOf(film, rest + t).bleed)
		expect(Math.max(...atRest)).toBeGreaterThan(0.5)
		expect(Math.min(...atRest)).toBe(0)
	})

	// @spec components/infrastructure/fan/web/route/welcome "Pieces drop out in Signal only"
	it('drops pieces of its letters in Signal only', () => {
		for (const t of times(filmEnd(film) + 1 + REST_PERIOD)) {
			const frame = frameOf(film, t)
			expect(frame.dropsPieces).toBe(film === 'signal')
		}
	})

	it('shows the finished name without a bleed as a still picture', () => {
		for (const t of [0, 1, 2.2, 9]) {
			const frame = frameOf(film, t, { still: true })
			const stage = stageOf(film)
			expect(frame.bleed).toBe(0)
			expect(frame.letters.map((l) => l.glyph).join('')).toBe('LIVERTYMUSIC')
			expect(frame).toEqual(frameOf(film, 5, { still: true }))
			expect(frame.letters[0].x).toBeCloseTo(stage.liverty[0].x, 0)
		}
	})
})

// @spec components/infrastructure/fan/web/route/welcome "The bleed follows the movement"
describe('the direction of the bleed', () => {
	const at = (film: OpeningFilm, t: number) => {
		const frame = frameOf(film, t)
		expect(frame.bleed).toBeGreaterThan(0)
		return frame.bleedField
	}

	it('runs along the edge of the record in Horizon, then vertically while MUSIC rises', () => {
		const stage = stageOf('horizon')
		for (const t of [0.42, 1.12, 1.8]) {
			const field = at('horizon', t)
			expect(field.kind).toBe('circle')
			expect(field.x).toBe(stage.width / 2)
			expect(field.y).toBeLessThan(stage.top)
		}
		const up = at('horizon', 2.22)
		expect(up.kind).toBe('line')
		expect(Math.cos(up.value)).toBeCloseTo(0)
		// MUSIC is on its way up at that moment.
		const music = frameOf('horizon', 2.22).letters.filter(
			(l) => l.word === Word.music,
		)
		expect(music.some((l) => l.y > stage.music[0].y + 1)).toBe(true)
	})

	it('goes round the record in Scratch, reversing with the scratch', () => {
		const back = at('scratch', 0.7)
		const forward = at('scratch', 0.86)
		expect(back.kind).toBe('circle')
		expect(forward.kind).toBe('circle')
		expect(back.value).toBe(-forward.value)
	})

	it('goes round the record in Beam', () => {
		expect(at('beam', 0.4)).toMatchObject({ kind: 'circle', value: -1 })
		expect(at('beam', 1.04)).toMatchObject({ kind: 'circle', value: 1 })
	})

	it('is horizontal in Signal', () => {
		for (const t of [0.12, 0.5, 1.92, 2.42]) {
			expect(at('signal', t)).toMatchObject({ kind: 'line', value: 0 })
		}
	})

	it('is vertical, then horizontal, then along the swing in Cross', () => {
		expect(at('cross', 0.16)).toMatchObject({
			kind: 'line',
			value: Math.PI / 2,
		})
		expect(at('cross', 0.5)).toMatchObject({ kind: 'line', value: 0 })
		expect(at('cross', 1.66).kind).toBe('circle')
	})

	it('follows the rays from the centre in Warp', () => {
		expect(at('warp', 0.36)).toMatchObject({ kind: 'rays', value: 1 })
		expect(at('warp', 1.74)).toMatchObject({ kind: 'rays', value: -1 })
	})
})

describe('a tap on the finished name', () => {
	it('runs along the rays for the whole tap, also over a bleed of the film', () => {
		// The strongest bleed of the slow movement comes 1.05 s into it.
		const pulse = filmEnd('horizon') + 1 + 1.05
		const tap = { time: pulse - 0.4, x: 300, y: 200 }
		const now = frameOf('horizon', pulse, { tap })
		expect(now.bleed).toBeCloseTo(0.75)
		expect(now.bleedField).toEqual({ x: 300, y: 200, kind: 'rays', value: 1 })
		// Over, the film's own direction is back.
		expect(frameOf('horizon', pulse + 0.11, { tap }).bleedField.kind).not.toBe(
			'rays',
		)
	})

	it('counts on a finished name, at most once a second', () => {
		const at = (time: number, x = 0) => ({ time, x, y: 0 })
		expect(countTap('horizon', null, at(2))).toBeNull()
		const first = countTap('horizon', null, at(3))
		expect(first).toEqual(at(3))
		expect(countTap('horizon', first, at(3.7, 9))).toBe(first)
		expect(countTap('horizon', first, at(3.95, 9))).toBe(first)
		expect(countTap('horizon', first, at(4.05, 9))).toEqual(at(4.05, 9))
	})

	it('bursts from the tapped point and ends', () => {
		const tap = { time: 3.2, x: 300, y: 200 }
		const now = frameOf('horizon', 3.2, { tap })
		expect(now.bleed).toBeCloseTo(0.95)
		expect(now.bleedField).toEqual({ x: 300, y: 200, kind: 'rays', value: 1 })
		expect(frameOf('horizon', 3.71, { tap }).bleed).toBe(0)
		expect(frameOf('horizon', 3.2, { tap, still: true }).bleed).toBe(0)
	})
})

describe('scrolling to Screen 1', () => {
	it('brings the finished name nearer', () => {
		const size = (scrolled: number): number =>
			frameOf('horizon', 6, { scrolled }).letters[0].size
		expect(size(0.5)).toBeGreaterThan(size(0) * 1.5)
	})
})

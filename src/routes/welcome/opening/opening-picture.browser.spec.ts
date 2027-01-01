import '@fontsource/righteous/latin-400.css'
import '../../../styles/main.css'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import { readBrandLight } from './opening-colors'
import { FILM_AFTER_TAP, OPENING_FILMS, type OpeningFilm } from './opening-film'
import type * as OpeningFilms from './opening-films'
import { type OpeningFrame, openingFrame } from './opening-films'
import { loadFace } from './opening-glyphs'
import { OpeningRenderer } from './opening-renderer'
import { waitingMotion } from './opening-waiting'
import { allowSoftwareWebgl } from './software-webgl.fixture'

// What a film does to the letters, read from the pictures it draws. A picture is
// compared with one of the same moment that differs in a single value.
vi.mock('./opening-films', { spy: true })
const films = await vi.importActual<typeof OpeningFilms>('./opening-films')

const WIDTH = 320
const HEIGHT = 180

const canvas = document.createElement('canvas')
let renderer: OpeningRenderer
let refuseSoftwareWebgl: () => void

beforeAll(async () => {
	refuseSoftwareWebgl = allowSoftwareWebgl()
	await loadFace()
	renderer = new OpeningRenderer(canvas, readBrandLight())
})

afterAll(() => {
	renderer.dispose()
	refuseSoftwareWebgl()
	vi.restoreAllMocks()
})

/** The brightness, 0 to 1, of every pixel on the canvas. */
function readBrightness(): Float32Array {
	const copy = document.createElement('canvas')
	copy.width = WIDTH
	copy.height = HEIGHT
	const ctx = copy.getContext('2d')!
	ctx.drawImage(canvas, 0, 0, WIDTH, HEIGHT)
	const { data } = ctx.getImageData(0, 0, WIDTH, HEIGHT)
	return Float32Array.from(
		{ length: WIDTH * HEIGHT },
		(_, i) => (data[i * 4] + data[i * 4 + 1] + data[i * 4 + 2]) / 765,
	)
}

/** The brightness of a film's picture. */
function brightness(
	film: OpeningFilm,
	time: number,
	change: Partial<OpeningFrame> = {},
): Float32Array {
	vi.mocked(openingFrame).mockImplementation((...args) => ({
		...films.openingFrame(...args),
		...change,
	}))
	renderer.resize(film, WIDTH, HEIGHT, 1, 1)
	renderer.draw(film, time)
	return readBrightness()
}

/** A strong bleed of each film while its letters are large. */
const BLEEDS: Readonly<Record<OpeningFilm, number>> = {
	horizon: 1.8,
	scratch: 0.72,
	beam: 1.8,
	signal: 0.5,
	cross: 4.55,
	warp: 4.65,
}

// @spec components/infrastructure/fan/web/route/welcome "Pieces drop out in Signal only"
describe('pieces of the letters', () => {
	/** The share of the letters that is dark although nothing else moved there. */
	const missing = (film: OpeningFilm, time: number): number => {
		const whole = brightness(film, time, { dropsPieces: false })
		const drawn = brightness(film, time)
		let lit = 0
		let gone = 0
		whole.forEach((value, i) => {
			if (value <= 0.5) return
			lit++
			if (drawn[i] < 0.25) gone++
		})
		return gone / lit
	}

	it('are missing in Signal until the bleed ends', () => {
		expect(missing('signal', BLEEDS.signal)).toBeGreaterThan(0.04)
		// The last bleed before the name rests is over at 2.62 s.
		expect(missing('signal', 3.2)).toBe(0)
	})

	it.each(OPENING_FILMS.filter((film) => film !== 'signal'))(
		'all stay in %s',
		(film) => {
			expect(missing(film, BLEEDS[film])).toBe(0)
		},
	)
})

// @spec components/infrastructure/fan/web/route/welcome "The bleed follows the movement"
// @spec components/infrastructure/fan/web/route/welcome "A tap starts Signal"
describe('the ring and the ripple of a tap', () => {
	/** The brightest pixel of Signal's waiting picture, `since` the tap. */
	const brightest = async (since: number): Promise<number> => {
		renderer.resize('signal', WIDTH, HEIGHT, 1, 1)
		await renderer.waitingReady('signal')
		const time = 3
		renderer.drawWaiting(
			'signal',
			{
				time: time + since,
				tap: { since, x: WIDTH / 2, y: HEIGHT / 2 },
				finger: [WIDTH / 2, HEIGHT / 2, 1],
				press: 1,
				...waitingMotion('signal', time, since),
			},
			false,
		)
		return readBrightness().reduce((a, b) => Math.max(a, b))
	}

	it('are gone before LIVE has its full light', async () => {
		expect(await brightest(0.1)).toBeGreaterThan(0.5)
		// A film's light comes up within its first 0.12 s (post.glsl). What is left
		// of the waiting picture then is the grain.
		for (const film of [0.08, 0.12, 0.16]) {
			expect(await brightest(FILM_AFTER_TAP.signal + film)).toBeLessThan(0.05)
		}
	})
})

describe('the tears of the bleed', () => {
	/**
	 * How the bleed changes the picture from row to row, over how it changes it
	 * from column to column. Strips torn sideways are long rows, each moved by a
	 * step of its own: above 1. Strips torn up and down give less than 1.
	 */
	const sideways = (film: OpeningFilm, time: number): number => {
		const torn = brightness(film, time)
		const calm = brightness(film, time, { bleed: 0 })
		const change = (x: number, y: number): number =>
			torn[y * WIDTH + x] - calm[y * WIDTH + x]
		let rows = 0
		let columns = 0
		for (let y = 0; y < HEIGHT - 1; y++) {
			for (let x = 0; x < WIDTH - 1; x++) {
				rows += Math.abs(change(x, y + 1) - change(x, y))
				columns += Math.abs(change(x + 1, y) - change(x, y))
			}
		}
		return rows / columns
	}

	it('run along the edge of the record in Horizon while the words ride it', () => {
		// In front, where the words stand, the edge runs sideways.
		for (const time of [0.42, 1.12, 1.8]) {
			expect(sideways('horizon', time)).toBeGreaterThan(1.05)
		}
	})

	it('run up and down in Horizon while MUSIC rises', () => {
		expect(sideways('horizon', 2.22)).toBeLessThan(0.9)
	})

	it('run sideways in Signal', () => {
		expect(sideways('signal', BLEEDS.signal)).toBeGreaterThan(1.05)
	})
})

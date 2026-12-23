import '@fontsource/righteous/latin-400.css'
import '../../../styles/main.css'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'

import {
	FLASH_LIMIT,
	type Flashing,
	measureFlashing,
} from './flash-meter.fixture'
import { readBrandLight } from './opening-colors'
import { OPENING_FILMS, type OpeningFilm } from './opening-film'
import { filmEnd, REST_PERIOD, type Tap, TAP_PAUSE } from './opening-films'
import { loadFace } from './opening-glyphs'
import { OpeningRenderer } from './opening-renderer'
import { allowSoftwareWebgl } from './software-webgl.fixture'

// The pictures depend only on the film's time, so the result is the same on
// any machine. The luminance is read on a 16 by 12 grid, so small pictures at
// half a device pixel per CSS pixel are enough: software WebGL takes 60 to 110 ms
// for one of these at full resolution and 25 ms at half (2026-12-23), and
// the shares it finds are the same to within 2 points.
const SCREENS = [
	['a PC-shaped screen', 320, 180],
	['a phone-shaped screen', 180, 390],
] as const
const SCALE = 0.5

let renderer: OpeningRenderer | null = null

beforeAll(async () => {
	allowSoftwareWebgl()
	await loadFace()
})

afterEach(() => {
	renderer?.dispose()
	renderer = null
})

function filmOn(film: OpeningFilm, width: number, height: number) {
	const canvas = document.createElement('canvas')
	renderer = new OpeningRenderer(canvas, readBrandLight())
	renderer.resize(film, width, height, SCALE, 1)
	return (time: number, tap: Tap | null = null): HTMLCanvasElement => {
		renderer!.draw(film, time, { tap })
		return canvas
	}
}

const report = ({ share, from }: Flashing): string =>
	`${(share * 100).toFixed(0)}% from ${from.toFixed(1)} s`

// @spec components/infrastructure/fan/web/route/welcome "Every film stays within the limit"
describe.each(OPENING_FILMS)('the opening film %s', (film) => {
	it.each(SCREENS)('does not flash on %s', (_, width, height) => {
		const draw = filmOn(film, width, height)
		// From the start through two repeats of the slow movement.
		const rest = filmEnd(film) + 1
		const alone = measureFlashing(draw, 0, rest + 2 * REST_PERIOD)
		expect(alone.share, report(alone)).toBeLessThanOrEqual(FLASH_LIMIT)

		// The same with a visitor who taps the finished name as fast as it counts.
		const complete = filmEnd(film)
		const tapped = measureFlashing(
			(time) => {
				const taps = Math.floor((time - complete) / TAP_PAUSE)
				return draw(time, {
					time: complete + taps * TAP_PAUSE,
					x: width / 2,
					y: height / 2,
				})
			},
			complete,
			rest + 2 * REST_PERIOD,
		)
		expect(tapped.share, report(tapped)).toBeLessThanOrEqual(FLASH_LIMIT)
	})
})

describe('the measurement', () => {
	it('reports a film made to blink 5 times a second', () => {
		const draw = filmOn('horizon', 320, 180)
		const picture = document.createElement('canvas')
		picture.width = 320
		picture.height = 180
		const ctx = picture.getContext('2d')!
		ctx.fillStyle = 'white'
		const blinking = measureFlashing(
			(time) => {
				if ((time * 5) % 1 < 0.5) ctx.drawImage(draw(time), 0, 0, 320, 180)
				else ctx.fillRect(0, 0, 320, 180)
				return picture
			},
			3,
			5,
		)
		expect(blinking.share, report(blinking)).toBeGreaterThan(FLASH_LIMIT)
	})
})

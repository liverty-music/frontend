// The painted body of a bubble, read back pixel by pixel, and the lines of its
// name, measured and drawn: both need a real 2D canvas.
import '@fontsource-variable/noto-sans-jp/wght.css'
import '@fontsource/roboto/latin-700.css'

import { beforeAll, describe, expect, it, vi } from 'vitest'

import { artistHue } from '../../adapter/view/artist-colors'
import {
	computeLabelLayout,
	LABEL_LETTER_HALF,
	LABEL_MIN_SIZE,
} from './label-layout'
import {
	measureWith,
	paintBubbleBody,
	paintGhostBody,
	paintLabel,
} from './sprite-paint'

const DISCOVERY = 'components/infrastructure/fan/web/route/discovery'

const RADIUS = 100
const SIZE = 320
const CENTRE = SIZE / 2
// Every 15 degrees, so a highlight or a light from one side shows.
const ANGLES = Array.from({ length: 24 }, (_, i) => (i * Math.PI) / 12)

type Paint = (ctx: CanvasRenderingContext2D) => void

/** The pixel at `distance` px from the centre of what `paint` draws. */
function painted(paint: Paint) {
	const canvas = document.createElement('canvas')
	canvas.width = SIZE
	canvas.height = SIZE
	const ctx = canvas.getContext('2d', { willReadFrequently: true })
	if (!ctx) throw new Error('no 2d context')
	paint(ctx)
	const { data } = ctx.getImageData(0, 0, SIZE, SIZE)
	return (distance: number, angle: number): number[] => {
		const x = Math.floor(CENTRE + distance * Math.cos(angle))
		const y = Math.floor(CENTRE + distance * Math.sin(angle))
		const i = (y * SIZE + x) * 4
		return [data[i], data[i + 1], data[i + 2], data[i + 3] / 255]
	}
}

function expectSoftFilm(paint: Paint): void {
	const at = painted(paint)
	const distances = Array.from({ length: 141 }, (_, i) => i)
	const alphas = distances.map((d) => at(d, 0)[3])
	const peak = Math.max(...alphas)

	// See-through at the centre.
	expect(alphas[0], 'centre').toBeLessThanOrEqual(0.25)
	// Strongest between 85% and 100% of the radius.
	expect(alphas.indexOf(peak), 'peak').toBeGreaterThanOrEqual(85)
	expect(alphas.indexOf(peak), 'peak').toBeLessThanOrEqual(100)
	// Faded to nothing by 110%.
	expect(Math.max(...alphas.slice(110)), 'beyond 110%').toBe(0)
	// No outline: it only grows up to the peak, only fades after it, and never
	// by a step the eye reads as a line.
	for (let d = 1; d < alphas.length; d++) {
		const step = alphas[d] - alphas[d - 1]
		if (d <= alphas.indexOf(peak))
			expect(step, `rising at ${d}`).toBeGreaterThan(-0.02)
		else expect(step, `fading at ${d}`).toBeLessThan(0.02)
		expect(Math.abs(step), `step at ${d}`).toBeLessThanOrEqual(0.06)
	}
	// The same in every direction: no highlight, no reflection.
	for (const d of [0, 20, 40, 60, 80, 90, 100, 105]) {
		const around = ANGLES.map((angle) => at(d, angle))
		for (let channel = 0; channel < 4; channel++) {
			const values = around.map((pixel) => pixel[channel])
			// A sampled pixel is up to a pixel off the distance, which on the
			// fading edge is 0.04 of alpha; a see-through pixel stores its colour
			// coarsely. A light from one side would differ far more.
			const tolerance = channel === 3 ? 0.05 : 16
			expect(
				Math.max(...values) - Math.min(...values),
				`channel ${channel} at ${d}`,
			).toBeLessThanOrEqual(tolerance)
		}
	}
}

describe('the painted body of a bubble', () => {
	it(`@spec ${DISCOVERY} "An artist's bubble"`, () => {
		expectSoftFilm((ctx) =>
			paintBubbleBody(ctx, CENTRE, CENTRE, RADIUS, artistHue('Vaundy')),
		)
	})

	it(`@spec ${DISCOVERY} "A ghost placeholder bubble"`, () => {
		expectSoftFilm((ctx) => paintGhostBody(ctx, CENTRE, CENTRE, RADIUS))
		// In its own violet: more blue than red, and more red than green.
		const [r, g, b] = painted((ctx) =>
			paintGhostBody(ctx, CENTRE, CENTRE, RADIUS),
		)(90, 0)
		expect(b).toBeGreaterThan(r)
		expect(r).toBeGreaterThan(g)
	})
})

// The two typefaces an Android phone draws a name in, pinned so that a name
// measures the same on every machine.
const FAMILY = 'Roboto, "Noto Sans JP Variable"'

/** The name as a bubble of `radius` draws it, and the width of its lines. */
function drawnName(name: string, radius: number) {
	const canvas = document.createElement('canvas')
	canvas.width = SIZE
	canvas.height = SIZE
	const ctx = canvas.getContext('2d')
	if (!ctx) throw new Error('no 2d context')
	const measure = measureWith(ctx)
	const pinned = (text: string, font: string) =>
		measure(text, font.replace('system-ui, sans-serif', FAMILY))
	const layout = computeLabelLayout(name, radius, pinned)
	const fillText = vi.spyOn(ctx, 'fillText')
	paintLabel(ctx, layout, CENTRE, CENTRE, artistHue(name))
	// The halo draws each line several times at one height.
	const drawn = new Map(fillText.mock.calls.map(([text, , y]) => [y, text]))
	const size = Number(/([\d.]+)px/.exec(layout.font)?.[1])
	const widths = [...drawn.values()].map((line) => pinned(line, layout.font))
	// The farthest corner of any line's letters from the bubble's centre.
	const reach = Math.max(
		...[...drawn.keys()].map((y, i) =>
			Math.hypot(
				widths[i] / 2,
				Math.abs(y - CENTRE) + size * LABEL_LETTER_HALF,
			),
		),
	)
	return { lines: [...drawn.values()], size, widths, reach, measure: pinned }
}

const withoutSpaces = (text: string) => text.replace(/\s+/g, '')

/** The whole name is drawn, in lines that stay inside the bubble. */
function expectWholeInside(name: string, radius: number) {
	const drawn = drawnName(name, radius)
	expect(withoutSpaces(drawn.lines.join(''))).toBe(withoutSpaces(name))
	expect(drawn.lines.length).toBeLessThanOrEqual(5)
	expect(drawn.size).toBeGreaterThanOrEqual(LABEL_MIN_SIZE)
	// At most 85% of the bubble's width, and inside its circle.
	expect(Math.max(...drawn.widths)).toBeLessThanOrEqual(radius * 1.7)
	expect(drawn.reach).toBeLessThanOrEqual(radius)
	return drawn
}

describe('the name on a bubble', () => {
	beforeAll(async () => {
		const loaded = await Promise.all([
			document.fonts.load('bold 20px Roboto'),
			document.fonts.load(
				'bold 20px "Noto Sans JP Variable"',
				'東京フィルハーモニー交響楽団',
			),
		])
		// A missing file would leave the names measured in another typeface.
		for (const faces of loaded) expect(faces.length).toBeGreaterThan(0)
	})

	it(`@spec ${DISCOVERY} "A long name on the smallest bubble"`, () => {
		expectWholeInside('ASIAN KUNG-FU GENERATION', 30)
	})

	it(`@spec ${DISCOVERY} "A long Japanese name on the smallest bubble"`, () => {
		const { lines } = expectWholeInside('東京フィルハーモニー交響楽団', 30)

		expect(lines.filter((line) => /^[ィー]/.test(line))).toEqual([])
	})

	it(`@spec ${DISCOVERY} "A smaller font size keeps a word whole"`, () => {
		const radius = 38
		const { lines, size, measure } = expectWholeInside(
			'THE ORAL CIGARETTES',
			radius,
		)

		// Too wide for a line at 38% of the radius.
		expect(
			measure('CIGARETTES', `bold ${radius * 0.38}px system-ui, sans-serif`),
		).toBeGreaterThan(radius * 1.7)
		expect(lines).toContain('CIGARETTES')
		expect(size).toBeLessThan(radius * 0.38)
		expect(size).toBeGreaterThan(LABEL_MIN_SIZE)
	})

	it(`@spec ${DISCOVERY} "A short last word"`, () => {
		const { lines } = expectWholeInside('PEOPLE 1', 33)

		// On one line with its space, or on a line each.
		expect(lines.join(' ')).toBe('PEOPLE 1')
	})

	it(`@spec ${DISCOVERY} "A name that cannot fit"`, () => {
		const radius = 30
		const { lines, widths, reach } = drawnName(
			'Aperture Science Psychoacoustics Laboratory',
			radius,
		)

		expect(lines[0]).toBe('Aperture')
		expect(lines.at(-1)).toMatch(/…$/)
		expect(Math.max(...widths)).toBeLessThanOrEqual(radius * 1.7)
		expect(reach).toBeLessThanOrEqual(radius)
	})

	// Text whose advances are rounded to whole pixels at the drawn size, as
	// Chromium on Linux does unless told otherwise, is wider than the layout
	// computed from one reference size.
	it('draws every line at the width the layout gave it', () => {
		for (const [name, radius] of [
			['boygenius', 45],
			['Radiohead', 41],
			['Official髭男dism', 30],
		] as const) {
			const canvas = document.createElement('canvas')
			const ctx = canvas.getContext('2d')
			if (!ctx) throw new Error('no 2d context')
			const measure = measureWith(ctx)
			const pinned = (text: string, font: string) =>
				measure(text, font.replace('system-ui, sans-serif', FAMILY))
			const layout = computeLabelLayout(name, radius, pinned)

			for (const line of layout.lines) {
				expect(pinned(line, layout.font), name).toBeLessThanOrEqual(
					radius * 1.7 + 0.5,
				)
			}
		}
	})

	it(`@spec ${DISCOVERY} "A short name"`, () => {
		const { lines, size } = expectWholeInside('Ado', 40)

		expect(lines).toEqual(['Ado'])
		expect(size).toBeCloseTo(40 * 0.38, 6)
	})
})

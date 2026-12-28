// The painted body of a bubble, read back pixel by pixel: it needs a real
// 2D canvas.
import { describe, expect, it } from 'vitest'

import { artistHue } from '../../adapter/view/artist-colors'
import { paintBubbleBody, paintGhostBody } from './sprite-paint'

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

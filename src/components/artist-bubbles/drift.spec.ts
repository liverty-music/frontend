// @vitest-environment node

import { describe, expect, it } from 'vitest'

import { driftOffset, stretch } from './drift'

const DISCOVERY = 'components/infrastructure/fan/web/route/discovery'

/** Resting places over a 412 × 660 field, and a minute of frames. */
const PLACES = [0, 100, 206, 311, 412].flatMap((x) =>
	[0, 165, 330, 495, 660].map((y) => ({ x, y })),
)
const TIMES = Array.from({ length: 60 * 60 }, (_, i) => i / 60)

describe('driftOffset', () => {
	it(`@spec ${DISCOVERY} "The fan only watches"`, () => {
		for (const { x, y } of PLACES) {
			const offsets = TIMES.map((t) => driftOffset(x, y, t))
			const xs = offsets.map((o) => o.dx)
			const ys = offsets.map((o) => o.dy)
			// Never more than 6 px from the resting place on either axis.
			expect(Math.max(...xs.map(Math.abs))).toBeLessThanOrEqual(6)
			expect(Math.max(...ys.map(Math.abs))).toBeLessThanOrEqual(6)
			// And it keeps moving: several px within the minute, on both axes.
			expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(4)
			expect(Math.max(...ys) - Math.min(...ys)).toBeGreaterThan(4)
		}
	})

	it('moves neighbours nearly together', () => {
		// Two touching bubbles of radius 40 shift against each other by about
		// 5 px at most (design.md decision 6).
		for (const t of TIMES) {
			const a = driftOffset(200, 300, t)
			const b = driftOffset(280, 300, t)
			expect(Math.hypot(a.dx - b.dx, a.dy - b.dy)).toBeLessThanOrEqual(5)
		}
	})
})

describe('stretch', () => {
	it(`@spec ${DISCOVERY} "The fan only watches" (the body's stretch)`, () => {
		for (const phase of [0, 1.7, 30, 45]) {
			const values = TIMES.map((t) => stretch(t, phase))
			expect(Math.max(...values.map(Math.abs))).toBeLessThanOrEqual(0.02)
			expect(Math.max(...values) - Math.min(...values)).toBeGreaterThan(0.03)
		}
	})

	it('runs each bubble in its own phase', () => {
		expect(stretch(1, 30)).not.toBeCloseTo(stretch(1, 45), 3)
	})
})

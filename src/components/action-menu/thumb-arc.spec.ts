import { describe, expect, it } from 'vitest'

import { LEAD, STEP, thumbArc } from './thumb-arc'

/** The items' centres, from the FAB's: x to the side, y upwards. */
function centres(count: number, width: number) {
	const { path, places } = thumbArc(count, width, 'right')
	const radius = Number(path.split(' ')[3])
	return places.map(({ distance }) => {
		const bend = distance / radius
		return {
			x: radius * (1 - Math.cos(bend)),
			y: radius * Math.sin(bend),
		}
	})
}

describe('thumbArc', () => {
	for (const count of [3, 4, 5, 6]) {
		for (const width of [320, 360, 390]) {
			it(`keeps ${count} items apart, on screen and curved at ${width}px`, () => {
				const items = centres(count, width)
				for (const [i, item] of items.entries()) {
					const before = items[i - 1] ?? { x: 0, y: 0 }
					const gap = Math.hypot(item.x - before.x, item.y - before.y)
					expect(gap).toBeGreaterThanOrEqual(52)
					expect(gap).toBeLessThanOrEqual(i === 0 ? LEAD + STEP : STEP)
					expect(width / 2 + item.x + 24).toBeLessThanOrEqual(width - 16 + 0.5)
				}
				const last = items[items.length - 1]
				// Rises more than it widens, and leans clearly to the side.
				expect(last.x).toBeLessThan(last.y)
				expect(last.x / last.y).toBeGreaterThan(0.38)
			})
		}
	}

	it('mirrors to the left hand', () => {
		const right = thumbArc(4, 390, 'right').path.split(' ')
		const left = thumbArc(4, 390, 'left').path.split(' ')
		expect(Number(left[8])).toBe(-Number(right[8]))
		expect(left[9]).toBe(right[9])
		expect(left[7]).toBe('0')
	})
})

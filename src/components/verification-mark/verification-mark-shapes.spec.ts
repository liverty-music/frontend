import { describe, expect, it } from 'vitest'

import {
	CHECKING_SHAPES,
	DEFAULT_SPATIAL,
	mix,
	pathOf,
	SLOW_SPATIAL,
	Spring,
	VERIFIED_SHAPE,
} from './verification-mark-shapes'

describe('verification-mark shapes', () => {
	it('have as many points as each other, so any morphs into any', () => {
		for (const shape of CHECKING_SHAPES) {
			expect(shape).toHaveLength(VERIFIED_SHAPE.length)
			expect(Math.max(...shape)).toBeLessThanOrEqual(1.001)
			expect(Math.min(...shape)).toBeGreaterThan(0.5)
		}
	})

	it('draw a closed path at the radius asked for', () => {
		const path = pathOf(VERIFIED_SHAPE, 78)

		expect(path.startsWith('M78.00 0.00L')).toBe(true)
		expect(path.endsWith('Z')).toBe(true)
	})

	it('mix from one shape to the other', () => {
		expect(mix([0, 1], [1, 0], 0)).toEqual([0, 1])
		expect(mix([0, 1], [1, 0], 0.5)).toEqual([0.5, 0.5])
		expect(mix([0, 1], [1, 0], 1)).toEqual([1, 0])
	})

	it.each([DEFAULT_SPATIAL, SLOW_SPATIAL])(
		'spring goes past its target and comes to rest on it (%o)',
		(token) => {
			const spring = new Spring(token, 0, 1)
			let highest = 0
			for (let frame = 0; frame < 120; frame++) {
				highest = Math.max(highest, spring.step(1 / 60))
			}

			expect(highest).toBeGreaterThan(1)
			expect(highest).toBeLessThan(1.05)
			expect(spring.settled).toBe(true)
		},
	)
})

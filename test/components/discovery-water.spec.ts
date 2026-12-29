import { describe, expect, it } from 'vitest'

import { shaftPivotX } from '../../src/components/discovery-water/shaft-pivot'

describe('a shaft of light', () => {
	it('hangs where the look was tuned, in a water 412 px wide', () => {
		expect(shaftPivotX(250, 1.2, 412)).toBe(310)
	})

	it('keeps its left edge at the same share of a wider water', () => {
		// 150 × 1.2 = 180 px wide on every screen, so half of it is 90 px.
		const leftShare = (310 - 90) / 412
		expect(shaftPivotX(250, 1.2, 1200)).toBeCloseTo(leftShare * 1200 + 90)
	})
})

import { describe, expect, it } from 'vitest'
import { fieldLayout } from './field-layout'
import { orbRadiusAt } from './stage-effects'

const DISCOVERY = 'components/infrastructure/fan/web/route/discovery'
const BUBBLES = 'components/infrastructure/fan/web/global/artist-bubbles'

// Discovery's orb baseline: half the FAB (28 px) less the 12 px it covers.
const BASELINE = 16
// Discovery's band for the swap tile (signed in): the 44 px floor, the 62 px
// tile and a 12 px step above it.
const TILE_BAND = 118

describe('fieldLayout', () => {
	it(`@spec ${DISCOVERY} "A tall phone shows about 30 bubbles"`, () => {
		// A Pixel-class phone in a browser: the field is 412 x 578.
		expect(fieldLayout(412, 578, BASELINE).displayCount).toBe(30)
	})

	it(`@spec ${DISCOVERY} "A short narrow phone shows fewer bubbles"`, () => {
		expect(fieldLayout(375, 381, BASELINE).displayCount).toBe(17)
	})

	it(`@spec ${DISCOVERY} "A very small field shows 15 bubbles"`, () => {
		const { floorY, displayCount } = fieldLayout(375, 330, BASELINE)
		// The area alone would hold 14.
		expect(Math.floor((0.75 * 375 * floorY) / 4480)).toBe(14)
		expect(displayCount).toBe(15)
	})

	it(`@spec ${DISCOVERY} "A large screen is capped at 50"`, () => {
		const { floorY, displayCount } = fieldLayout(412, 1011, BASELINE)
		// The area would hold 56.
		expect(Math.floor((0.75 * 412 * floorY) / 4480)).toBe(56)
		expect(displayCount).toBe(50)
	})

	it('shows at least 15 bubbles even when no area is left above the floor', () => {
		expect(fieldLayout(320, 100, BASELINE).displayCount).toBe(15)
	})

	it('counts the same at every width for the same area', () => {
		// Width enters only through the area: no width breakpoint.
		const narrow = fieldLayout(389, 600, BASELINE)
		const wide = fieldLayout(390, 600, BASELINE)
		expect(wide.floorY).toBe(narrow.floorY)
		expect(wide.maxOrbRadius).toBe(narrow.maxOrbRadius)
	})

	it('sets the floor 20 px above the top of the 3-follow orb on the baseline', () => {
		const height = 600
		const { floorY } = fieldLayout(412, height, BASELINE)
		const orbTop = height - BASELINE - 2 * orbRadiusAt(3, height)
		expect(orbTop - floorY).toBeCloseTo(20, 10)
	})

	it(`@spec ${DISCOVERY} "A short field keeps its bubbles clear of the swap tile"`, () => {
		// Over the 3-follow orb alone the floor would be 99 px up at 330 px.
		expect(330 - fieldLayout(375, 330, BASELINE).floorY).toBeLessThan(TILE_BAND)
		expect(fieldLayout(375, 330, BASELINE, TILE_BAND).floorY).toBe(
			330 - TILE_BAND,
		)
		// A taller field's floor is already above the tile: unchanged.
		expect(fieldLayout(412, 578, BASELINE, TILE_BAND).floorY).toBe(
			fieldLayout(412, 578, BASELINE).floorY,
		)
	})

	it('grows the orb to 11 % of the field height', () => {
		expect(fieldLayout(412, 600, BASELINE).maxOrbRadius).toBeCloseTo(66, 10)
	})

	it(`@spec ${BUBBLES} "Bubble area remains usable"`, () => {
		for (let height = 400; height <= 1600; height += 10) {
			for (const width of [320, 375, 412, 768]) {
				const { floorY } = fieldLayout(width, height, BASELINE)
				expect(floorY / height).toBeGreaterThanOrEqual(0.65)
			}
		}
	})
})

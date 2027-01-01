import { describe, expect, it } from 'vitest'

import { filmFill } from './opening-films'
import { openingPlaces } from './opening-places'
import { layOutStage, type TextMeter } from './opening-stage'

/** A typeface whose letters are all as wide as they are high. */
const meter: TextMeter = {
	advance: (text) => text.length * 0.7,
	ink: (text) => ({ left: 0, width: text.length * 0.7 }),
	capHeight: 0.7,
}

const SCREENS = [
	[320, 568],
	[412, 860],
	[740, 320],
	[1280, 720],
] as const

describe('the places around the opening picture', () => {
	it.each(SCREENS)(
		'keeps the words below the record and above the scroll control on %i × %i',
		(width, height) => {
			const stage = layOutStage(width, height, filmFill('beam'), meter)
			const { middle, words } = openingPlaces('beam', stage)
			const record = Math.min(width * 0.45, height * 0.36)
			// Half a line of the words, which are 13 to 17 px high.
			expect(words - 9).toBeGreaterThan(middle + record)
			// The arrow of the control is 16 px high in its 48 px.
			expect(words + 9).toBeLessThan(height - 32)
		},
	)

	it('puts the words of Signal in the middle of its ring, and finds the I of MUSIC', () => {
		const stage = layOutStage(412, 860, filmFill('signal'), meter)
		const places = openingPlaces('signal', stage)
		expect(places.words).toBe(places.middle)
		expect(stage.music[3].glyph).toBe('I')
		expect([places.letterX, places.letterY]).toEqual([
			stage.music[3].x,
			stage.music[3].y,
		])
	})
})

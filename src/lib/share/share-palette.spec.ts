import { afterEach, describe, expect, it } from 'vitest'

import { readStageColors } from './share-palette'

const TOKENS = {
	'--color-stage-home': 'oklch(72% 0.2 55deg)',
	'--color-stage-near': 'oklch(75% 0.18 195deg)',
	'--color-stage-away': 'oklch(68% 0.25 330deg)',
}

describe('readStageColors', () => {
	afterEach(() => {
		for (const token of Object.keys(TOKENS)) {
			document.documentElement.style.removeProperty(token)
		}
	})

	it('reads the stage tokens from the stylesheet', () => {
		for (const [token, value] of Object.entries(TOKENS)) {
			document.documentElement.style.setProperty(token, value)
		}
		expect(readStageColors()).toEqual({
			home: TOKENS['--color-stage-home'],
			nearby: TOKENS['--color-stage-near'],
			away: TOKENS['--color-stage-away'],
		})
	})

	it('throws when a token is empty', () => {
		document.documentElement.style.setProperty(
			'--color-stage-home',
			TOKENS['--color-stage-home'],
		)
		document.documentElement.style.setProperty(
			'--color-stage-away',
			TOKENS['--color-stage-away'],
		)
		expect(() => readStageColors()).toThrow('--color-stage-near')
	})
})

import { describe, expect, it } from 'vitest'
import { wrap } from './timetable-image'

/** One unit of width per character. */
const length = (s: string) => [...s].length

describe('wrap', () => {
	it('breaks at word boundaries', () => {
		expect(wrap('Zepp DiverCity Tokyo', 14, 2, length)).toEqual([
			'Zepp DiverCity',
			'Tokyo',
		])
	})

	it('breaks a word wider than a line between its characters', () => {
		expect(wrap('abcdefgh', 3, 3, length)).toEqual(['abc', 'def', 'gh'])
	})

	it('ends the last line with an ellipsis when the text does not fit', () => {
		const lines = wrap('one two three four five', 9, 2, length)

		expect(lines).toHaveLength(2)
		expect(lines[1].endsWith('…')).toBe(true)
		expect(length(lines[1])).toBeLessThanOrEqual(9)
	})
})

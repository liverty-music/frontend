import { describe, expect, it } from 'vitest'

import { toLyrics, toSpoken } from './lyrics'

const words = (text: string): string[][] =>
	toLyrics(text).map((line) =>
		line.words.map((word) => word.map((c) => c.char).join('')),
	)

describe('tutorial lyrics', () => {
	it('keeps a Latin word together and a mark with the character before it', () => {
		expect(words('遠征！AWAY へ！')).toEqual([['遠征！', 'AWAY', ' ', 'へ！']])
	})

	it('keeps a word whole with the particles and endings that follow it', () => {
		expect(words('カードをタップして、チケットや会場をチェック')).toEqual([
			['カードを', 'タップして、', 'チケットや', '会場を', 'チェック'],
		])
	})

	it('numbers the characters across lines and marks the silent ones', () => {
		const chars = toLyrics('あ！\nい').flatMap((line) => line.words.flat())

		expect(chars.map((c) => [c.char, c.index, c.silent])).toEqual([
			['あ', 0, false],
			['！', 1, true],
			['い', 2, false],
		])
	})

	it('speaks the line without its breaks, keeping a space between Latin words', () => {
		expect(toSpoken('遠征してでも\n会いたい')).toBe('遠征してでも会いたい')
		expect(toSpoken("Artists you'd\ntravel to see")).toBe(
			"Artists you'd travel to see",
		)
	})
})

// The rules of the layout itself, with widths that need no canvas. The names on
// real bubbles are in sprite-paint.browser.spec.ts.
import { describe, expect, it } from 'vitest'

import { computeLabelLayout, LABEL_REF_SIZE, labelFont } from './label-layout'

/**
 * Width that grows with the font size, like a canvas: Latin 0.6em, Japanese and
 * Korean 1em, space 0.3em.
 */
function measure(text: string, font: string): number {
	const size = Number(/bold ([\d.]+)px/.exec(font)?.[1])
	let em = 0
	for (const character of text) {
		if (character.charCodeAt(0) > 0x2fff) em += 1
		else if (character === ' ') em += 0.3
		else em += 0.6
	}
	return em * size
}

/** `measure` with a "W" as wide as a Japanese character, as in bold fonts. */
const measureWideW = (text: string, font: string) =>
	measure(text.replaceAll('W', 'あ'), font)

const linesOf = (name: string, radius: number, width = measure) =>
	computeLabelLayout(name, radius, width).lines

describe('the layout of a name', () => {
	it('keeps small kana, the long vowel mark and closing punctuation off a line start', () => {
		const name = 'ディー。ヴァイオリニッシュ、ファンタスティック！'

		for (let radius = 30; radius <= 45; radius++) {
			for (const line of linesOf(name, radius)) {
				expect(line).not.toMatch(/^[ィァッュー。、！]/)
			}
		}
	})

	it('splits a word only when no font size holds the name whole', () => {
		// 9 letters are 54 px at 10 px: wider than any line of a 30 px bubble.
		expect(linesOf('OFFICIALS', 30).join('')).toBe('OFFICIALS')
		expect(linesOf('OFFICIALS', 30).length).toBeGreaterThan(1)
		// The same word fits a 45 px bubble in a smaller size.
		expect(linesOf('OFFICIALS', 45)).toEqual(['OFFICIALS'])
	})

	it('splits only the word that is too wide, when another one has to be', () => {
		// FOUNDATION is wider than any line of a 30 px bubble at 10 px; STEREO
		// is not, though it is wider than the narrow top line.
		const lines = linesOf('STEREO DIVE FOUNDATION', 30)

		expect(lines.join('').replaceAll(' ', '')).toBe('STEREODIVEFOUNDATION')
		expect(lines.join(' ')).toContain('STEREO DIVE')
	})

	it('leaves no single character alone at the end of a name', () => {
		for (let radius = 30; radius <= 45; radius++) {
			for (const name of [
				'アナーキー・ストッキング',
				'OFFICIALS',
				'Composure',
			]) {
				const lines = linesOf(name, radius)

				expect([...(lines.at(-1) ?? '')].length, name).toBeGreaterThan(1)
			}
		}
	})

	it('does not start the rest of a split word with punctuation', () => {
		for (let radius = 30; radius <= 45; radius++) {
			for (const line of linesOf('abcdefg!hijklmn!opqrstu', radius)) {
				expect(line).not.toMatch(/^!/)
			}
		}
	})

	it('breaks Korean at its spaces, as Latin text', () => {
		expect(linesOf('방탄소년단 방탄', 45)).toEqual(['방탄소년단', '방탄'])
	})

	it('keeps a combined character together', () => {
		// が written as か and a combining mark, as some sources store it.
		const name = 'が'.repeat(12).normalize('NFD')

		for (const line of linesOf(name, 30)) {
			expect(line).not.toMatch(/^\u3099/)
		}
	})

	it('ends a name too long for the bubble in "…"', () => {
		const lines = linesOf(Array(30).fill('word').join(' '), 30)

		expect(lines.at(-1)).toMatch(/…$/)
		expect(lines.length).toBeLessThanOrEqual(5)
	})

	it('splits a too-wide word of a name too long for the bubble', () => {
		// "International" alone is wider than any line of a 30 px bubble, so the
		// name is not cut back to the word before it.
		const lines = linesOf(
			'The International Noise Conspiracy and Its Many Other Members',
			30,
		)

		expect(lines.join('')).toContain('Internat')
		expect(lines.at(-1)).toMatch(/…$/)
	})

	it('leaves no single letter of a split word before the "…"', () => {
		const tail = ' and Its Many Other Members of the Wider Family Band'

		for (let letters = 9; letters <= 30; letters++) {
			const name = `The ${'x'.repeat(letters)}${tail}`

			expect(linesOf(name, 30).at(-1), `${letters} letters`).not.toMatch(
				/^.…$/u,
			)
		}
	})

	it('uses one line less rather than end in one wide letter of a split word', () => {
		// The narrow last line holds two "W"s, but only one with the "…".
		const tail = ' WWWWWWWWWWWW and Its Many Other Members of the Family'

		for (let words = 2; words <= 8; words++) {
			const head = 'My Band of the Band of the Band'
				.split(' ')
				.slice(0, words)
				.join(' ')
			for (let radius = 30; radius <= 45; radius++) {
				const last = linesOf(head + tail, radius, measureWideW).at(-1)

				expect(last, `${head} at ${radius}`).not.toMatch(/^W…$/)
			}
		}
	})

	it('draws nothing for an empty name', () => {
		expect(linesOf('', 40)).toEqual([])
	})

	it('measures each string once, at one reference font', () => {
		const calls: [string, string][] = []
		computeLabelLayout(
			'The Pretty Reckless Of Many Words',
			45,
			(text, font) => {
				calls.push([text, font])
				return measure(text, font)
			},
		)

		expect(new Set(calls.map(([, font]) => font))).toEqual(
			new Set([labelFont(LABEL_REF_SIZE)]),
		)
		const texts = calls.map(([text]) => text)
		expect(new Set(texts).size).toBe(texts.length)
	})
})

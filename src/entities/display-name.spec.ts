import { describe, expect, it } from 'vitest'

import { displayNameProblem } from './display-name'

const SPEC = 'components/entity/user'

describe('the display name rule', () => {
	it.each([
		['Japanese with an instrument', 'りん🎸'],
		['emoji with a variation selector', 'miku❤️'],
		['spaces inside', 'ライブ 大好き'],
		['joined emoji', '👨‍👩‍👧'],
		['20 full-width characters', 'あ'.repeat(20)],
		['20 code points of two UTF-16 units each', '🎸'.repeat(20)],
	])(`@spec ${SPEC} "Japanese name with an emoji": %s`, (_, name) => {
		expect(displayNameProblem(name)).toBeNull()
	})

	it.each([
		['code point a newer Unicode assigns', '\u{1FAE9}'],
		['code point never assigned', '\u{0378}'],
	])(`@spec ${SPEC} "Emoji newer than the server": %s`, (_, name) => {
		expect(displayNameProblem(name)).toBeNull()
	})

	it(`@spec ${SPEC} "Too long"`, () => {
		expect(displayNameProblem('a'.repeat(21))).toBe('tooLong')
	})

	it.each([
		['leading space', ' りん'],
		['trailing space', 'りん '],
		['only a full-width space', '\u3000'],
		['trailing full-width space', 'りん\u3000'],
	])(`@spec ${SPEC} "White space at an end": %s`, (_, name) => {
		expect(displayNameProblem(name)).toBe('invalid')
	})

	it.each([
		['line break', 'り\nん'],
		['trailing line break', 'りん\n'],
		['line separator', 'り\u2028ん'],
		['right-to-left override', 'り\u202Eん'],
		['left-to-right mark', 'り\u200Eん'],
		['Arabic letter mark', 'り\u061Cん'],
		['isolate', 'り\u2066ん'],
		['control character', 'り\u0000ん'],
	])(`@spec ${SPEC} "Line break or direction change": %s`, (_, name) => {
		expect(displayNameProblem(name)).toBe('invalid')
	})

	it.each([
		['empty', ''],
		['zero width joiner alone', '\u200D'],
		['Hangul filler alone', '\u3164'],
		['variation selector alone', '\uFE0F'],
		['combining mark first', '\u0301a'],
		['blank Braille pattern inside', 'a\u2800b'],
		['halfwidth Hangul filler at the end', 'a\uFFA0'],
		['private use first', '\uE000'],
	])(`@spec ${SPEC} "Invisible characters only": %s`, (_, name) => {
		expect(displayNameProblem(name)).toBe('invalid')
	})
})

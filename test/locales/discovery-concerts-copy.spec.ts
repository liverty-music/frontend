import { describe, expect, it } from 'vitest'

import en from '../../src/locales/en/translation.json'
import ja from '../../src/locales/ja/translation.json'

type Tree = { [key: string]: string | Tree }

/** Flatten a translation subtree to `dotted.key → string`. */
function flatten(tree: Tree, prefix: string): Map<string, string> {
	const out = new Map<string, string>()
	for (const [key, value] of Object.entries(tree)) {
		const path = `${prefix}.${key}`
		if (typeof value === 'string') out.set(path, value)
		else for (const entry of flatten(value, path)) out.set(...entry)
	}
	return out
}

// Hiragana, katakana or kanji.
const JAPANESE = /[぀-ヿ㐀-鿿]/

describe('the Concerts view copy', () => {
	// The view's own strings and the swap tile's labels on Discovery.
	const jaKeys = new Map([
		...flatten(ja.discoveryConcerts as Tree, 'discoveryConcerts'),
		...flatten(ja.discovery.swap as Tree, 'discovery.swap'),
	])
	const enKeys = new Map([
		...flatten(en.discoveryConcerts as Tree, 'discoveryConcerts'),
		...flatten(en.discovery.swap as Tree, 'discovery.swap'),
	])

	// @spec components/infrastructure/fan/web/route/discovery "Concerts view strings are natural Japanese"
	it('keeps the Japanese and English bundles at parity and fully translated', () => {
		expect([...jaKeys.keys()].sort()).toEqual([...enKeys.keys()].sort())

		// Every Japanese string is written in Japanese — none is left as the
		// English source or as a bare placeholder. Whether the phrasing reads
		// naturally is judged in review; this guards against untranslated copy.
		// The follow action reads 「Follow」 / 「Following」 in both locales
		// (bottom-sheet "Follow CTA in Concert Sheet").
		const english = new Set([
			'discoveryConcerts.follow.action',
			'discoveryConcerts.follow.following',
		])
		const untranslated = [...jaKeys]
			.filter(([key]) => !english.has(key))
			.filter(([, text]) => !JAPANESE.test(text.replace(/\{\{\w+\}\}/g, '')))
			.map(([key]) => key)
		expect(untranslated).toEqual([])
		const copiedFromEnglish = [...jaKeys]
			.filter(([key]) => !english.has(key))
			.filter(([key, text]) => text === enKeys.get(key))
			.map(([key]) => key)
		expect(copiedFromEnglish).toEqual([])
		expect(jaKeys.get('discoveryConcerts.follow.action')).toBe('Follow')
		expect(jaKeys.get('discovery.swap.toConcerts')).toBe('ライブ')
		expect(jaKeys.get('discovery.swap.toArtists')).toBe('アーティスト')
	})
})

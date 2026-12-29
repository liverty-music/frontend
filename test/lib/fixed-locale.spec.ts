import { describe, expect, it } from 'vitest'

/**
 * The formatters write dates and numbers in the fan's language. A locale
 * written into a call shows one language's format on every screen, and for a
 * yen amount no rendered text differs between Japanese and English, so the
 * sources are read instead.
 */
const sources = import.meta.glob<string>(
	[
		'/src/**/*.ts',
		'/shared/**/*.ts',
		'!/**/*.spec.ts',
		'!/**/*.stories.ts',
		'!/**/*.fixture.ts',
	],
	{ query: '?raw', import: 'default', eager: true },
)

const FIXED_LOCALE = [
	// value.toLocaleString('ja-JP'), date.toLocaleDateString('en-US', …)
	/toLocale\w*String\(\s*['"]/,
	// new Intl.NumberFormat('ja-JP', …); other fixed locales read parts by machine.
	/Intl\.\w+Format\(\s*['"]ja/,
	// (locale = 'ja-JP')
	/locale(?::\s*string)?\s*=\s*['"]/,
]

describe('date and number formatting', () => {
	// @spec components/infrastructure/fan/web/global/i18n "Date formatting follows active locale"
	it('writes no locale into a formatter call', () => {
		expect(Object.keys(sources).length).toBeGreaterThan(100)

		const fixed = Object.entries(sources)
			.filter(([, code]) => FIXED_LOCALE.some((pattern) => pattern.test(code)))
			.map(([path]) => path)

		expect(fixed).toEqual([])
	})
})

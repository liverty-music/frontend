import '../styles/main.css'
import { afterEach, describe, expect, it } from 'vitest'

import { tokenColorHex } from './css-color'

describe('tokenColorHex', () => {
	const root = document.documentElement

	afterEach(() => {
		root.removeAttribute('style')
	})

	it('converts an oklch() token to #rrggbb', () => {
		root.style.setProperty('--test-color', 'oklch(100% 0 0deg)')
		expect(tokenColorHex('--test-color')).toBe('#ffffff')

		root.style.setProperty('--test-color', 'oklch(from #336699 l c h)')
		expect(tokenColorHex('--test-color')).toBe('#336699')
	})

	it('keeps a colour outside sRGB within #rrggbb', () => {
		root.style.setProperty('--test-color', 'oklch(70% 0.4 330deg)')
		expect(tokenColorHex('--test-color')).toMatch(/^#[0-9a-f]{6}$/)
	})

	it('reads every token the card form uses', () => {
		for (const token of [
			'--color-brand-primary',
			'--md-sys-color-surface-container-highest',
			'--md-sys-color-on-surface',
			'--md-sys-color-on-surface-variant',
			'--md-sys-color-error',
		] as const) {
			expect(tokenColorHex(token), token).toMatch(/^#[0-9a-f]{6}$/)
		}
	})

	it('fails for a token that does not exist or is transparent', () => {
		expect(() => tokenColorHex('--no-such-token')).toThrow('--no-such-token')

		root.style.setProperty('--test-color', 'oklch(50% 0.1 30deg / 50%)')
		expect(() => tokenColorHex('--test-color')).toThrow('--test-color')
	})
})

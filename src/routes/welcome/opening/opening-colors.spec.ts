import { afterEach, describe, expect, it } from 'vitest'

import { lightOf, readBrandLight } from './opening-colors'

describe('readBrandLight', () => {
	const root = document.createElement('div')

	afterEach(() => root.remove())

	const show = (primary: string): void => {
		root.style.setProperty('--color-brand-primary', primary)
		root.style.setProperty('--color-brand-secondary', 'oklch(62% 0.25 255deg)')
		root.style.setProperty('--color-brand-accent', 'oklch(82% 0.22 140deg)')
		document.body.append(root)
	}

	it('reads the tokens as linear light', () => {
		show('oklch(65% 0.28 350deg)')
		const { magenta, lime, blue } = readBrandLight(root)
		// The numbers the owner approved in the prototype.
		for (const [light, approved] of [
			[magenta, [0.959, 0.004, 0.38]],
			[lime, [0.144, 0.78, 0.072]],
			[blue, [0.004, 0.227, 0.978]],
		] as const) {
			light.forEach((value, i) => {
				expect(Math.abs(value - approved[i])).toBeLessThan(0.002)
			})
		}
	})

	it('fails on a colour it cannot read', () => {
		show('')
		expect(() => readBrandLight(root)).toThrow('--color-brand-primary')
		show('rebeccapurple')
		expect(() => readBrandLight(root)).toThrow('rebeccapurple')
	})
})

describe('lightOf', () => {
	it('keeps a colour sRGB can show as it is', () => {
		for (const channel of lightOf(1, 0, 0)) expect(channel).toBeCloseTo(1, 2)
	})
})

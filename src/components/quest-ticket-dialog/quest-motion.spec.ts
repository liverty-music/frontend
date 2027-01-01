import { afterEach, describe, expect, it } from 'vitest'

import { throwBits } from './quest-motion'

describe('throwBits', () => {
	const original = Element.prototype.animate

	afterEach(() => {
		Element.prototype.animate = original
	})

	it('removes the paper bits of a flight that is cancelled', async () => {
		const cancels: (() => void)[] = []
		Element.prototype.animate = function animate() {
			const finished = new Promise<Animation>((_, reject) => {
				cancels.push(() => reject(new DOMException('', 'AbortError')))
			})
			return { finished } as unknown as Animation
		}
		const into = document.createElement('div')

		throwBits(into, document.createElement('div'), ['#fff'])
		expect(into.children.length).toBeGreaterThan(0)
		for (const cancel of cancels) cancel()
		await new Promise((done) => setTimeout(done, 0))

		expect(into.children).toHaveLength(0)
	})
})

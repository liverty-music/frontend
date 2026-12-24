import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'

import { atSize, atWidth } from './viewport'

// `page.viewport` can resolve before the frame has rendered at the new size,
// now and then on the real window. Stand-in here: the window's size is a box
// resized at once, so no rendering step can have come in between, every time.
describe.each([
	['atSize', (check: () => Promise<void>) => atSize(915, 412, check)],
	['atWidth', (check: () => Promise<void>) => atWidth(915, check)],
])('%s', (_name, atTheSize) => {
	let box: HTMLElement
	let observer: ResizeObserver
	/** The widths the box's observer has been told, in order. */
	let told: number[]

	beforeEach(async () => {
		box = document.body.appendChild(document.createElement('div'))
		box.style.width = `${innerWidth}px`
		told = []
		await new Promise<void>((resolve) => {
			observer = new ResizeObserver(([entry]) => {
				told.push(entry.contentRect.width)
				resolve()
			})
			observer.observe(box)
		})
		vi.spyOn(page, 'viewport').mockImplementation(async (width) => {
			box.style.width = `${width}px`
		})
	})

	afterEach(() => {
		vi.restoreAllMocks()
		observer.disconnect()
		box.remove()
	})

	it('runs the check once resize observers have been told the new size', async () => {
		await atTheSize(async () => {
			expect(told).toEqual([innerWidth, 915])
		})
	})

	it('returns once they have been told the old size again', async () => {
		await atTheSize(async () => {})

		expect(told).toEqual([innerWidth, 915, innerWidth])
	})
})

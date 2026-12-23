import { describe, expect, it, vi } from 'vitest'

import { HomeAreaSheet } from '../../src/components/home-area-sheet/home-area-sheet'

function sheet(onHomeSelected = vi.fn()) {
	const sut = new HomeAreaSheet()
	sut.onHomeSelected = onHomeSelected
	const reset = vi.fn()
	sut.selector = { reset } as never
	return { sut, reset, onHomeSelected }
}

describe('HomeAreaSheet', () => {
	it('opens on the first step of the selector, and resets it on close', () => {
		const { sut, reset } = sheet()

		sut.open()
		expect(sut.isOpen).toBe(true)
		sut.onSheetClosed()

		expect(sut.isOpen).toBe(false)
		expect(reset).toHaveBeenCalledTimes(2)
	})

	it('closes only after the caller handled the choice', async () => {
		let finish!: () => void
		const { sut } = sheet(
			vi.fn(
				() =>
					new Promise<void>((resolve) => {
						finish = resolve
					}),
			),
		)
		sut.open()

		const done = sut.select('JP-13')
		expect(sut.isOpen).toBe(true)
		finish()
		await done

		expect(sut.isOpen).toBe(false)
	})

	it('stays open when the caller rejects (saving failed)', async () => {
		const { sut } = sheet(vi.fn().mockRejectedValue(new Error('unavailable')))
		sut.open()

		await expect(sut.select('JP-13')).rejects.toThrow('unavailable')

		expect(sut.isOpen).toBe(true)
	})
})

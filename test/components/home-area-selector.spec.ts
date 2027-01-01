import {
	afterEach,
	beforeEach,
	describe,
	expect,
	it,
	type Mock,
	vi,
} from 'vitest'

import { createTestContainer } from '../helpers/create-container'

const { HomeAreaSelector } =
	await import('../../src/components/home-area-selector/home-area-selector')

// HomeAreaSelector is a pure selection UI after the passive-concert-discovery
// refactor: it injects no IUserStore / IAuthService and performs no persistence.
// Its sole output is the onHomeSelected(code) callback; callers own the save.
describe('HomeAreaSelector', () => {
	let sut: InstanceType<typeof HomeAreaSelector>
	let onHomeSelected: Mock<(code: string) => void | Promise<void>>

	beforeEach(() => {
		onHomeSelected = vi.fn<(code: string) => void | Promise<void>>()

		const container = createTestContainer()
		container.register(HomeAreaSelector)
		sut = container.get(HomeAreaSelector)
		sut.onHomeSelected = onHomeSelected
	})

	afterEach(() => {
		vi.restoreAllMocks()
		localStorage.clear()
	})

	describe('region selection', () => {
		it('sets selectedRegion', () => {
			const region = sut.regions[0]
			sut.selectRegion(region)
			expect(sut.selectedRegion).toBe(region)
		})

		it('backToRegions clears selection', () => {
			sut.selectRegion(sut.regions[0])
			sut.backToRegions()
			expect(sut.selectedRegion).toBeNull()
		})
	})

	describe('confirmSelection', () => {
		it('emits onHomeSelected with the prefecture or city code', async () => {
			await sut.selectPrefecture('JP-27')
			await sut.selectQuickCity('JP-13')

			expect(onHomeSelected.mock.calls).toEqual([['JP-27'], ['JP-13']])
		})

		it('ignores another choice while the first is still being saved', async () => {
			let finish!: () => void
			onHomeSelected.mockReturnValueOnce(
				new Promise<void>((resolve) => {
					finish = resolve
				}),
			)
			const first = sut.selectPrefecture('JP-13')
			await sut.selectPrefecture('JP-27')

			expect(onHomeSelected).toHaveBeenCalledExactlyOnceWith('JP-13')
			finish()
			await first
		})

		it('takes another choice after the caller rejected one', async () => {
			onHomeSelected.mockRejectedValueOnce(new Error('unavailable'))

			await sut.selectPrefecture('JP-13')
			await sut.selectPrefecture('JP-13')

			expect(onHomeSelected).toHaveBeenCalledTimes(2)
		})

		it('does not write to localStorage (caller owns persistence)', async () => {
			await sut.selectPrefecture('JP-13')
			expect(localStorage.getItem('guest.home')).toBeNull()
		})
	})

	describe('currentCode highlight', () => {
		it('accepts a currentCode bindable used to highlight the active option', () => {
			sut.currentCode = 'JP-27'
			expect(sut.currentCode).toBe('JP-27')
		})
	})
})

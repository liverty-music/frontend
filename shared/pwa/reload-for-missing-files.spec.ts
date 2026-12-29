import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { isReloading, reloadForMissingFiles } from './reload-for-missing-files'

function fakeWindow(online = true) {
	return {
		navigator: { onLine: online },
		location: { reload: vi.fn() },
	}
}

describe('reloadForMissingFiles', () => {
	beforeEach(() => {
		vi.useFakeTimers()
	})

	afterEach(() => {
		vi.useRealTimers()
		vi.restoreAllMocks()
		sessionStorage.clear()
	})

	it('reloads', () => {
		const win = fakeWindow()

		reloadForMissingFiles(win)

		expect(win.location.reload).toHaveBeenCalledOnce()
	})

	// @spec components/infrastructure/fan/web/global/page-delivery "The file still cannot be loaded after the reload"
	it('does not reload again within a minute, even after the page restarted', () => {
		reloadForMissingFiles(fakeWindow())
		vi.advanceTimersByTime(59_000)
		const restarted = fakeWindow()

		reloadForMissingFiles(restarted)

		expect(restarted.location.reload).not.toHaveBeenCalled()
	})

	it('says the page is being reloaded only when it is', () => {
		const reloaded = fakeWindow()
		const offline = fakeWindow(false)

		expect(reloadForMissingFiles(reloaded)).toBe(true)
		expect(reloadForMissingFiles(offline)).toBe(false)

		expect(isReloading(reloaded)).toBe(true)
		expect(isReloading(offline)).toBe(false)
	})

	it('reloads again for a failure more than a minute later', () => {
		const win = fakeWindow()
		reloadForMissingFiles(win)
		vi.advanceTimersByTime(60_000)

		reloadForMissingFiles(win)

		expect(win.location.reload).toHaveBeenCalledTimes(2)
	})

	// @spec components/infrastructure/fan/web/global/page-delivery "A file fails to load while offline"
	it('does not reload while offline', () => {
		const win = fakeWindow(false)

		reloadForMissingFiles(win)

		expect(win.location.reload).not.toHaveBeenCalled()
	})

	it('does not reload when the reload cannot be remembered', () => {
		vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
			throw new Error('blocked')
		})
		const win = fakeWindow()

		reloadForMissingFiles(win)

		expect(win.location.reload).not.toHaveBeenCalled()
	})
})

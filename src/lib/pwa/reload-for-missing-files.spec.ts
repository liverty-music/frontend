import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
	reloadForMissingFiles,
	reloadWhileStarting,
} from './reload-for-missing-files'

function fakeWindow(online = true) {
	const target = new EventTarget()
	return {
		addEventListener: target.addEventListener.bind(target),
		removeEventListener: target.removeEventListener.bind(target),
		navigator: { onLine: online },
		location: { reload: vi.fn() },
		fail: () => target.dispatchEvent(new Event('vite:preloadError')),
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

	it('reloads for a failed file only until start-up has finished', () => {
		const win = fakeWindow()
		const started = reloadWhileStarting(win)
		win.fail()
		expect(win.location.reload).toHaveBeenCalledOnce()
		vi.advanceTimersByTime(60_000)

		started()
		win.fail()

		expect(win.location.reload).toHaveBeenCalledOnce()
	})
})

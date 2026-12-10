import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { reloadOnPreloadError } from './reload-on-preload-error'

function fakeWindow(online = true) {
	const target = new EventTarget()
	const reload = vi.fn()
	reloadOnPreloadError({
		addEventListener: target.addEventListener.bind(target),
		navigator: { onLine: online },
		location: { reload },
	})
	return {
		reload,
		fail: () => target.dispatchEvent(new Event('vite:preloadError')),
	}
}

describe('reloadOnPreloadError', () => {
	beforeEach(() => {
		vi.useFakeTimers()
	})

	afterEach(() => {
		vi.useRealTimers()
		vi.restoreAllMocks()
		sessionStorage.clear()
	})

	// @spec components/infrastructure/fan/web/global/page-delivery "A screen's file was replaced by a release"
	it('reloads when a file of a screen cannot be loaded', () => {
		const { reload, fail } = fakeWindow()

		fail()

		expect(reload).toHaveBeenCalledTimes(1)
	})

	// @spec components/infrastructure/fan/web/global/page-delivery "The file still cannot be loaded after the reload"
	it('does not reload again within a minute, even after the page restarted', () => {
		fakeWindow().fail()
		vi.advanceTimersByTime(59_000)
		const restarted = fakeWindow()

		restarted.fail()

		expect(restarted.reload).not.toHaveBeenCalled()
	})

	it('reloads again for a failure more than a minute later', () => {
		const { reload, fail } = fakeWindow()
		fail()
		vi.advanceTimersByTime(60_000)

		fail()

		expect(reload).toHaveBeenCalledTimes(2)
	})

	// @spec components/infrastructure/fan/web/global/page-delivery "A file fails to load while offline"
	it('does not reload while offline', () => {
		const { reload, fail } = fakeWindow(false)

		fail()

		expect(reload).not.toHaveBeenCalled()
	})

	it('does not reload when the reload cannot be remembered', () => {
		vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
			throw new Error('blocked')
		})
		const { reload, fail } = fakeWindow()

		fail()

		expect(reload).not.toHaveBeenCalled()
	})
})

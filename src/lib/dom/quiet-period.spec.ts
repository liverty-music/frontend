import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { quietPeriod } from './quiet-period'

const PERIOD_MS = 1500

describe('quietPeriod', () => {
	let now: number
	let frames: Map<number, FrameRequestCallback>
	let done: ReturnType<typeof vi.fn<() => void>>

	/** The page renders one frame, `gap` ms after the one before it. */
	function render(gap = 16): void {
		now += gap
		const due = [...frames.values()]
		frames.clear()
		for (const callback of due) callback(now)
	}

	/** Renders at 60 frames a second for `ms`. */
	function renderFor(ms: number): void {
		for (let t = 0; t < ms; t += 16) render()
	}

	beforeEach(() => {
		vi.useFakeTimers()
		now = 0
		let id = 0
		frames = new Map()
		vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
			frames.set(++id, cb)
			return id
		})
		vi.stubGlobal('cancelAnimationFrame', (handle: number) => {
			frames.delete(handle)
		})
		done = vi.fn<() => void>()
	})

	afterEach(() => {
		vi.unstubAllGlobals()
		vi.useRealTimers()
	})

	it('does not count a stall of the page as silence', () => {
		const wait = quietPeriod(PERIOD_MS, done)
		wait.restart()
		// The main thread is held past the whole period, then the page renders
		// again; the scroll that waited reports only some frames later.
		vi.advanceTimersByTime(PERIOD_MS + 200)
		render(PERIOD_MS + 200)
		for (let i = 0; i < 5; i++) render()
		expect(done).not.toHaveBeenCalled()

		wait.restart()
		renderFor(PERIOD_MS - 100)
		expect(done).not.toHaveBeenCalled()
	})

	it('does not count a stall between two frames as silence', () => {
		quietPeriod(PERIOD_MS, done).restart()
		render()
		vi.advanceTimersByTime(PERIOD_MS + 200)
		render(PERIOD_MS + 200)
		for (let i = 0; i < 5; i++) render()

		expect(done).not.toHaveBeenCalled()
	})

	it('ends once after the period when nothing ever restarts it', () => {
		quietPeriod(PERIOD_MS, done).restart()
		vi.advanceTimersByTime(PERIOD_MS)
		renderFor(PERIOD_MS + 50)

		expect(done).toHaveBeenCalledOnce()
		expect(frames.size).toBe(0)
	})

	it('ends on a page that renders slowly all the time', () => {
		quietPeriod(PERIOD_MS, done).restart()
		vi.advanceTimersByTime(PERIOD_MS)
		for (let i = 0; i < 20; i++) render(400)

		expect(done).toHaveBeenCalledOnce()
	})

	it('leaves nothing pending once cancelled', () => {
		const wait = quietPeriod(PERIOD_MS, done)
		wait.restart()
		render()
		wait.cancel()
		vi.advanceTimersByTime(PERIOD_MS)
		renderFor(PERIOD_MS + 50)

		expect(done).not.toHaveBeenCalled()
		expect(frames.size).toBe(0)
	})
})

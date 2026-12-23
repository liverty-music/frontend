import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { DisplayTimer } from './display-timer'

const SPEC = 'components/infrastructure/fan/web/global/snack-bar'

describe('DisplayTimer', () => {
	let expired: ReturnType<typeof vi.fn<() => void>>
	let sut: DisplayTimer

	/** Advance to just before `ms` and to `ms`, reporting whether it ran out. */
	function expiredAround(ms: number): [boolean, boolean] {
		vi.advanceTimersByTime(ms - 1)
		const before = expired.mock.calls.length > 0
		vi.advanceTimersByTime(1)
		return [before, expired.mock.calls.length > 0]
	}

	beforeEach(() => {
		vi.useFakeTimers()
		expired = vi.fn()
		sut = new DisplayTimer(expired)
	})

	afterEach(() => {
		sut.stop()
		vi.useRealTimers()
	})

	it('runs out once, after the time it was started with', () => {
		sut.start(4000)
		expect(expiredAround(4000)).toEqual([false, true])
		vi.advanceTimersByTime(60_000)
		expect(expired).toHaveBeenCalledOnce()
	})

	it('never runs out for an infinite time', () => {
		sut.start(Number.POSITIVE_INFINITY)
		sut.pause('hovered')
		sut.resume('hovered')
		vi.advanceTimersByTime(600_000)
		expect(expired).not.toHaveBeenCalled()
	})

	it(`@spec ${SPEC} "Holding pauses the timer"`, () => {
		sut.start(4000)
		vi.advanceTimersByTime(3000)
		sut.pause('held')
		vi.advanceTimersByTime(5000)
		expect(expired).not.toHaveBeenCalled()
		sut.resume('held')
		expect(expiredAround(1000)).toEqual([false, true])
	})

	it(`@spec ${SPEC} "A moving swipe pauses the timer"`, () => {
		sut.start(4000)
		vi.advanceTimersByTime(3000)
		// 1 s left; the swipe keeps the snack moving for 2 s.
		sut.pause('scrolling')
		vi.advanceTimersByTime(2000)
		expect(expired).not.toHaveBeenCalled()
		sut.resume('scrolling')
		expect(expiredAround(1000)).toEqual([false, true])
	})

	it(`@spec ${SPEC} "Pointer over a snack with an action"`, () => {
		sut.start(10_000)
		vi.advanceTimersByTime(6000)
		sut.pause('hovered')
		vi.advanceTimersByTime(60_000)
		expect(expired).not.toHaveBeenCalled()
		sut.resume('hovered')
		// The 4 s that were left.
		expect(expiredAround(4000)).toEqual([false, true])
	})

	it(`@spec ${SPEC} "Focus inside a snack"`, () => {
		sut.start(10_000)
		sut.pause('focused')
		vi.advanceTimersByTime(60_000)
		expect(expired).not.toHaveBeenCalled()
		sut.resume('focused')
		expect(expiredAround(10_000)).toEqual([false, true])
	})

	it('waits until every reason has gone', () => {
		sut.start(4000)
		sut.pause('focused')
		sut.pause('hovered')
		sut.resume('hovered')
		vi.advanceTimersByTime(60_000)
		expect(expired).not.toHaveBeenCalled()
		sut.resume('focused')
		expect(expiredAround(4000)).toEqual([false, true])
	})

	it('keeps the time left when paused twice for the same reason', () => {
		sut.start(4000)
		vi.advanceTimersByTime(1000)
		sut.pause('scrolling')
		vi.advanceTimersByTime(500)
		sut.pause('scrolling')
		vi.advanceTimersByTime(500)
		sut.resume('scrolling')
		expect(expiredAround(3000)).toEqual([false, true])
	})

	it('does not run out once stopped, whatever resumes afterwards', () => {
		sut.start(4000)
		sut.pause('held')
		sut.stop()
		sut.resume('held')
		vi.advanceTimersByTime(60_000)
		expect(expired).not.toHaveBeenCalled()
	})

	it('counts the time left on the clock it is given', () => {
		let now = 0
		const scheduled: number[] = []
		const own = new DisplayTimer(expired, {
			now: () => now,
			setTimeout: (_callback, ms) => {
				scheduled.push(ms)
				return 0 as unknown as ReturnType<typeof setTimeout>
			},
			clearTimeout: () => {},
		})
		own.start(4000)
		now = 1000
		own.pause('held')
		now = 9000
		own.resume('held')
		expect(scheduled).toEqual([4000, 3000])
	})
})

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/** The item's host element: the popover, with the exit motion it plays. */
const host = {
	showPopover: vi.fn(),
	hidePopover: vi.fn(),
	getAnimations: vi.fn((): Array<{ finished: Promise<unknown> }> => []),
	dispatchEvent: vi.fn(),
}

vi.mock('aurelia', async (importOriginal) => {
	const actual = await importOriginal<typeof import('aurelia')>()
	// The host for `INode`; the page's clock for `ISnackClock`, which the fake
	// timers drive.
	const { pageClock } = await import('./display-timer')
	return {
		...actual,
		resolve: vi.fn((key: unknown) => (key === actual.INode ? host : pageClock)),
	}
})

import { Snack, type SnackOptions } from './snack'
import { SnackItem, type SnackLeavingDetail, visibleRatio } from './snack-item'

const SPEC = 'components/infrastructure/fan/web/global/snack-bar'

describe('SnackItem', () => {
	let sut: SnackItem
	let dismiss: ReturnType<typeof vi.fn<() => void>>

	/** Show `message` as the snack bar would, with a handle that records dismisses. */
	function show(message: string, options?: SnackOptions): Snack {
		const snack = new Snack(message, 'info', options)
		dismiss = vi.fn()
		snack.handle = { dismiss }
		sut.snack = snack
		sut.attached()
		return snack
	}

	/** Advance to just before `ms` and to `ms`, reporting whether it was dismissed. */
	function dismissedAround(ms: number): [boolean, boolean] {
		vi.advanceTimersByTime(ms - 1)
		const before = dismiss.mock.calls.length > 0
		vi.advanceTimersByTime(1)
		return [before, dismiss.mock.calls.length > 0]
	}

	beforeEach(() => {
		vi.useFakeTimers()
		vi.clearAllMocks()
		host.getAnimations.mockReturnValue([])
		sut = new SnackItem()
	})

	afterEach(async () => {
		await sut.detaching()
		vi.useRealTimers()
	})

	// @spec components/infrastructure/fan/web/global/snack-bar "A message is shown"
	it('shows its popover when attached', () => {
		show('Hello')
		expect(host.showPopover).toHaveBeenCalledOnce()
	})

	describe('display time', () => {
		// @spec components/infrastructure/fan/web/global/snack-bar "Auto-dismiss after duration"
		it(`@spec ${SPEC} "Short message"`, () => {
			const message = 'パスキーを追加しました。'
			expect([...message]).toHaveLength(12)
			show(message)
			expect(dismissedAround(4000)).toEqual([false, true])
		})

		it('keeps the short duration up to 30 characters', () => {
			show('あ'.repeat(30))
			expect(dismissedAround(4000)).toEqual([false, true])
		})

		it(`@spec ${SPEC} "Long message"`, () => {
			show('あ'.repeat(50))
			expect(dismissedAround(10000)).toEqual([false, true])
		})

		it(`@spec ${SPEC} "Two short lines"`, () => {
			show('シェアできませんでした', {
				detail: 'サービスに不具合が起きています',
			})
			expect(dismissedAround(4000)).toEqual([false, true])
		})

		it(`@spec ${SPEC} "Two lines that are long together"`, () => {
			// Each line alone is short enough for 4 s.
			show('Hype を変更できませんでした', {
				detail: 'インターネットにつながっていません',
			})
			expect(dismissedAround(10000)).toEqual([false, true])
		})

		it('counts characters as shown, not UTF-16 units', () => {
			// 30 emoji are 60 UTF-16 units but 30 characters.
			show('🎫'.repeat(30))
			expect(dismissedAround(4000)).toEqual([false, true])
		})

		it('keeps a snack with an action for 10 s', () => {
			show('Undo?', { action: { label: 'Undo', callback: vi.fn() } })
			expect(dismissedAround(10000)).toEqual([false, true])
		})

		it(`@spec ${SPEC} "Snack with its own duration"`, () => {
			show('Update available', { duration: Number.POSITIVE_INFINITY })
			vi.advanceTimersByTime(600_000)
			expect(dismiss).not.toHaveBeenCalled()
		})
	})

	describe('holding', () => {
		it(`@spec ${SPEC} "Holding pauses the timer"`, () => {
			show('パスキーを追加しました。')
			vi.advanceTimersByTime(3000)
			sut.onPointerDown()
			vi.advanceTimersByTime(5000)
			expect(dismiss).not.toHaveBeenCalled()
			window.dispatchEvent(new Event('pointerup'))
			expect(dismissedAround(1000)).toEqual([false, true])
		})

		it('resumes when the pointer is released off the snack', () => {
			show('パスキーを追加しました。')
			sut.onPointerDown()
			vi.advanceTimersByTime(10_000)
			expect(dismiss).not.toHaveBeenCalled()
			// Released elsewhere on the page.
			window.dispatchEvent(new Event('pointerup'))
			expect(dismissedAround(4000)).toEqual([false, true])
		})

		it(`@spec ${SPEC} "A moving swipe pauses the timer"`, () => {
			show('パスキーを追加しました。')
			vi.advanceTimersByTime(3000)
			// A trackpad swipe: no touch, the wheel moves the snack for 2 s and
			// it snaps back to its place.
			sut.onWheel()
			sut.onScroll()
			vi.advanceTimersByTime(2000)
			expect(dismiss).not.toHaveBeenCalled()
			sut.onScrollEnd()
			expect(dismissedAround(1000)).toEqual([false, true])
		})

		it('keeps the timer paused while a swipe scrolls after the touch was taken over', () => {
			show('パスキーを追加しました。')
			sut.onPointerDown()
			sut.onScroll()
			// The browser takes a touch over for scrolling with pointercancel.
			window.dispatchEvent(new Event('pointercancel'))
			vi.advanceTimersByTime(10_000)
			expect(dismiss).not.toHaveBeenCalled()
			sut.onScrollEnd()
			expect(dismissedAround(4000)).toEqual([false, true])
		})
	})

	describe('hover and focus', () => {
		it(`@spec ${SPEC} "Pointer over a snack with an action"`, () => {
			show('通知をオンにしますか？', {
				action: { label: 'オン', callback: vi.fn() },
			})
			vi.advanceTimersByTime(6000)
			sut.onPointerEnter()
			vi.advanceTimersByTime(60_000)
			expect(dismiss).not.toHaveBeenCalled()
			sut.onPointerLeave()
			// The 4 s that were left.
			expect(dismissedAround(4000)).toEqual([false, true])
		})

		it(`@spec ${SPEC} "Focus inside a snack"`, () => {
			show('通知をオンにしますか？', {
				action: { label: 'オン', callback: vi.fn() },
			})
			sut.onFocusIn()
			vi.advanceTimersByTime(60_000)
			expect(dismiss).not.toHaveBeenCalled()
			sut.onFocusOut(new FocusEvent('focusout', { relatedTarget: null }))
			expect(dismissedAround(10_000)).toEqual([false, true])
		})

		it("keeps waiting while focus moves between the snack's own buttons", () => {
			show('通知をオンにしますか？', {
				action: { label: 'オン', callback: vi.fn() },
			})
			const button = document.createElement('button')
			sut.surface = document.createElement('div')
			sut.surface.append(button)
			sut.onFocusIn()
			sut.onFocusOut(new FocusEvent('focusout', { relatedTarget: button }))
			vi.advanceTimersByTime(60_000)
			expect(dismiss).not.toHaveBeenCalled()
		})

		it('keeps waiting while the pointer is released over the snack with focus still inside', () => {
			show('通知をオンにしますか？', {
				action: { label: 'オン', callback: vi.fn() },
			})
			sut.onFocusIn()
			sut.onPointerEnter()
			sut.onPointerLeave()
			vi.advanceTimersByTime(60_000)
			expect(dismiss).not.toHaveBeenCalled()
		})
	})

	describe('Esc', () => {
		it('dismisses on Esc while focus is inside the snack', () => {
			show('通知をオンにしますか？', {
				action: { label: 'オン', callback: vi.fn() },
			})
			sut.onFocusIn()
			sut.onKeydown(new KeyboardEvent('keydown', { key: 'a' }))
			expect(dismiss).not.toHaveBeenCalled()
			sut.onKeydown(new KeyboardEvent('keydown', { key: 'Escape' }))
			expect(dismiss).toHaveBeenCalledOnce()
		})
	})

	describe('swipe', () => {
		/** Lays the surface out `offset` px from the middle of a 320 px scroller. */
		function layOut(offset: number): void {
			const box = (left: number, width: number) =>
				({ left, right: left + width, width }) as DOMRect
			// The scroller's padding reaches 16 px past the 288 px surface.
			sut.swipe = { getBoundingClientRect: () => box(0, 320) } as HTMLElement
			sut.surface = {
				getBoundingClientRect: () => box(16 + offset, 288),
			} as HTMLElement
		}

		it('measures how much of the surface is left in the scroller', () => {
			const scroller = { left: 0, right: 320, width: 320 }
			expect(visibleRatio({ left: 16, right: 304, width: 288 }, scroller)).toBe(
				1,
			)
			expect(
				visibleRatio({ left: -144, right: 144, width: 288 }, scroller),
			).toBe(0.5)
			// Resting in a gutter, only the shadow room overlaps it.
			expect(
				visibleRatio({ left: -272, right: 16, width: 288 }, scroller),
			).toBeCloseTo(16 / 288)
			expect(
				visibleRatio({ left: -400, right: -112, width: 288 }, scroller),
			).toBe(0)
			expect(visibleRatio({ left: 0, right: 0, width: 0 }, scroller)).toBe(0)
		})

		it(`@spec ${SPEC} "Swipe past the dismiss point"`, () => {
			show('Saved')
			layOut(0)
			sut.onPointerDown()
			window.dispatchEvent(new Event('pointercancel'))
			// Still moving towards the gutter: not judged yet.
			layOut(-200)
			sut.onScroll()
			expect(dismiss).not.toHaveBeenCalled()
			// At rest in the gutter.
			layOut(-288)
			sut.onScrollEnd()
			expect(dismiss).toHaveBeenCalledOnce()
		})

		it(`@spec ${SPEC} "Short swipe"`, () => {
			show('Saved')
			layOut(0)
			sut.onPointerDown()
			window.dispatchEvent(new Event('pointercancel'))
			layOut(-100)
			sut.onScroll()
			// Snapped back to its place.
			layOut(0)
			sut.onScrollEnd()
			expect(dismiss).not.toHaveBeenCalled()
			expect(dismissedAround(4000)).toEqual([false, true])
		})

		it('ignores a scroll position nobody swiped (the initial centring)', () => {
			show('Saved')
			layOut(-288)
			sut.onScroll()
			sut.onScrollEnd()
			expect(dismiss).not.toHaveBeenCalled()
		})
	})

	describe('actions', () => {
		// @spec components/infrastructure/fan/web/global/snack-bar "A snack with an action"
		it('calls the action callback and dismisses', () => {
			const callback = vi.fn()
			show('undo', { action: { label: 'Undo', callback } })
			sut.onAction()
			expect(callback).toHaveBeenCalledOnce()
			expect(dismiss).toHaveBeenCalledOnce()
		})

		it('dismisses on the close button', () => {
			show('Saved')
			sut.onClose()
			expect(dismiss).toHaveBeenCalledOnce()
		})
	})

	describe('leaving', () => {
		/** The `snack-leaving` events the item dispatched on its host. */
		function leavingEvents(): CustomEvent<SnackLeavingDetail>[] {
			return host.dispatchEvent.mock.calls
				.map(([event]) => event as CustomEvent<SnackLeavingDetail>)
				.filter((event) => event.type === 'snack-leaving')
		}

		// @spec components/infrastructure/fan/web/global/snack-bar "It rises and sinks"
		it('is detached only after the exit motion has ended', async () => {
			show('Saved')
			// The 500 ms exit transition ends 490 ms after hidePopover().
			host.getAnimations.mockReturnValue([
				{ finished: new Promise((r) => setTimeout(r, 490)) },
			])
			let ended = false
			const detached = sut.detaching().then(() => {
				ended = true
			})

			expect(host.hidePopover).toHaveBeenCalledOnce()
			await vi.advanceTimersByTimeAsync(100)
			expect(ended).toBe(false)
			await vi.advanceTimersByTimeAsync(390)
			await detached
			expect(ended).toBe(true)
		})

		// @spec components/infrastructure/fan/web/global/snack-bar "With reduced motion"
		it('is detached at once when no motion plays', async () => {
			show('Saved')
			let ended = false
			void sut.detaching().then(() => {
				ended = true
			})
			await vi.advanceTimersByTimeAsync(0)
			expect(ended).toBe(true)
		})

		it('reports the exit with the promise it returns, before returning', () => {
			show('Saved')
			const done = sut.detaching()
			const events = leavingEvents()
			expect(events).toHaveLength(1)
			expect(events[0].detail.done).toBe(done)
		})

		it('ends even when an exit animation is cancelled', async () => {
			show('Saved')
			host.getAnimations.mockReturnValue([
				{ finished: Promise.reject(new DOMException('', 'AbortError')) },
			])
			await expect(sut.detaching()).resolves.toBeUndefined()
		})

		it('stops its timer when it leaves', async () => {
			show('Saved')
			await sut.detaching()
			vi.advanceTimersByTime(10_000)
			expect(dismiss).not.toHaveBeenCalled()
		})

		it('stops listening for a release on the window', async () => {
			show('Saved')
			sut.onPointerDown()
			await sut.detaching()
			window.dispatchEvent(new Event('pointerup'))
			vi.advanceTimersByTime(10_000)
			expect(dismiss).not.toHaveBeenCalled()
		})
	})
})

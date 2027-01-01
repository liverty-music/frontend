import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { glideTo } from './glide'

describe('a glide', () => {
	let frames: ((now: number) => void)[]
	let now: number
	let scroller: HTMLElement
	let target: HTMLElement

	beforeEach(() => {
		frames = []
		now = 0
		vi.spyOn(performance, 'now').mockImplementation(() => now)
		vi.stubGlobal('requestAnimationFrame', (step: (now: number) => void) =>
			frames.push(step),
		)
		vi.stubGlobal('cancelAnimationFrame', () => {
			frames = []
		})
		scroller = document.createElement('div')
		target = document.createElement('div')
		scroller.append(target)
		target.getBoundingClientRect = () =>
			({ top: 800 - scroller.scrollTop }) as DOMRect
		scroller.getBoundingClientRect = () => ({ top: 0 }) as DOMRect
	})

	afterEach(() => {
		vi.unstubAllGlobals()
		vi.restoreAllMocks()
	})

	const at = (time: number) => {
		now = time
		const due = frames
		frames = []
		for (const step of due) step(time)
		return scroller.scrollTop
	}

	it('moves to the target in its time, and lets the page snap again after it', () => {
		glideTo(scroller, target, 1000)
		expect(scroller.style.scrollSnapType).toBe('none')
		expect(at(0)).toBe(0)
		expect(at(250)).toBeLessThan(200)
		expect(at(500)).toBe(400)
		expect(at(1000)).toBe(800)
		expect(frames).toEqual([])
		expect(scroller.style.scrollSnapType).toBe('')
	})

	it.each(['wheel', 'touchstart'])('gives way to a %s', (type) => {
		glideTo(scroller, target, 1000)
		at(500)
		scroller.dispatchEvent(new Event(type))
		expect(frames).toEqual([])
		expect(scroller.scrollTop).toBe(400)
		expect(scroller.style.scrollSnapType).toBe('')
	})

	it.each(['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '])(
		'gives way to the key "%s", wherever the focus is',
		(key) => {
			glideTo(scroller, target, 1000)
			at(500)
			document.body.dispatchEvent(
				new KeyboardEvent('keydown', { key, bubbles: true }),
			)
			expect(frames).toEqual([])
			expect(scroller.scrollTop).toBe(400)
			expect(scroller.style.scrollSnapType).toBe('')
		},
	)

	it('goes on while the key that started it is held', () => {
		glideTo(scroller, target, 1000)
		at(500)
		document.body.dispatchEvent(
			new KeyboardEvent('keydown', {
				key: 'Enter',
				repeat: true,
				bubbles: true,
			}),
		)
		expect(at(1000)).toBe(800)
	})

	it('jumps when it has no time', () => {
		glideTo(scroller, target, 0)
		expect(scroller.scrollTop).toBe(800)
		expect(frames).toEqual([])
	})
})

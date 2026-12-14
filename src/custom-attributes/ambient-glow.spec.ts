import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const canvas = document.createElement('canvas')

vi.mock('aurelia', async (importOriginal) => {
	const actual = await importOriginal<typeof import('aurelia')>()
	return {
		...actual,
		resolve: vi.fn((token: unknown) =>
			(token as { friendlyName?: string }).friendlyName ===
			'IAnimationPreference'
				? { reducedMotion: true }
				: canvas,
		),
	}
})

import { AmbientGlowCustomAttribute } from './ambient-glow'

/** A `ResizeObserver` the test drives: it records what it watches. */
class FakeResizeObserver {
	static instances: FakeResizeObserver[] = []
	watching = new Set<Element>()
	constructor(readonly callback: () => void) {
		FakeResizeObserver.instances.push(this)
	}
	observe(el: Element): void {
		this.watching.add(el)
	}
	unobserve(el: Element): void {
		this.watching.delete(el)
	}
	disconnect(): void {
		this.watching.clear()
	}
}

describe('AmbientGlowCustomAttribute', () => {
	let rect = { width: 0, height: 0 }
	let draws: number

	beforeEach(() => {
		FakeResizeObserver.instances = []
		vi.stubGlobal('ResizeObserver', FakeResizeObserver)
		rect = { width: 400, height: 300 }
		draws = 0
		canvas.getBoundingClientRect = () => rect as DOMRect
		// jsdom has no 2d context: a minimal one that counts frames drawn.
		canvas.getContext = (() => ({
			setTransform: vi.fn(),
			clearRect: vi.fn(),
			drawImage: () => {
				draws++
			},
			globalAlpha: 1,
		})) as unknown as typeof canvas.getContext
		HTMLCanvasElement.prototype.getContext = (() => ({
			createRadialGradient: () => ({ addColorStop: vi.fn() }),
			fillRect: vi.fn(),
		})) as unknown as typeof canvas.getContext
	})

	afterEach(() => {
		vi.unstubAllGlobals()
	})

	it('re-measures when the canvas changes size without the window changing', () => {
		const sut = new AmbientGlowCustomAttribute()
		sut.attached()
		const [observer] = FakeResizeObserver.instances
		expect(observer.watching.has(canvas)).toBe(true)

		const before = canvas.width
		rect = { width: 800, height: 300 } // only the canvas's box changed
		observer.callback()
		expect(canvas.width).toBeGreaterThan(before)
		// Reduced motion has no loop, so the resize repaints the one frame.
		expect(draws).toBeGreaterThan(0)
	})

	it('seeds the field once a canvas that started at 0x0 has a size', () => {
		rect = { width: 0, height: 0 }
		const sut = new AmbientGlowCustomAttribute()
		sut.attached()
		const [observer] = FakeResizeObserver.instances
		draws = 0
		rect = { width: 400, height: 300 }
		observer.callback()
		expect(draws).toBeGreaterThan(0)
	})

	it('stops observing once detached', () => {
		const sut = new AmbientGlowCustomAttribute()
		sut.attached()
		sut.detaching()
		const [observer] = FakeResizeObserver.instances
		expect(observer.watching.size).toBe(0)
	})
})

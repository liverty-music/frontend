import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const canvas = document.createElement('canvas')
const preference = { reducedMotion: true }

vi.mock('aurelia', async (importOriginal) => {
	const actual = await importOriginal<typeof import('aurelia')>()
	return {
		...actual,
		resolve: vi.fn((token: unknown) =>
			(token as { friendlyName?: string }).friendlyName ===
			'IAnimationPreference'
				? preference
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
	let stops: string[]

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
		preference.reducedMotion = true
		document.documentElement.style.setProperty(
			'--color-brand-primary',
			'oklch(65% 0.28 350deg)',
		)
		stops = []
		HTMLCanvasElement.prototype.getContext = (() => ({
			createRadialGradient: () => ({
				addColorStop: (_: number, color: string) => stops.push(color),
			}),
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

	// @spec components/infrastructure/fan/web/route/welcome "Ambient background is decorative and non-blocking"
	it('moves its motes while it is seen, stands still under reduced motion', () => {
		vi.useFakeTimers({
			toFake: ['requestAnimationFrame', 'cancelAnimationFrame'],
		})
		try {
			preference.reducedMotion = false
			const moving = new AmbientGlowCustomAttribute()
			moving.attached()
			draws = 0
			vi.advanceTimersToNextFrame()
			expect(draws).toBeGreaterThan(0)
			moving.detaching()

			preference.reducedMotion = true
			const still = new AmbientGlowCustomAttribute()
			still.attached()
			draws = 0
			vi.advanceTimersToNextFrame()
			expect(draws).toBe(0)
			still.detaching()
		} finally {
			vi.useRealTimers()
		}
	})

	// @spec components/infrastructure/fan/web/route/welcome "Ambient background is decorative and non-blocking"
	it('stands still as soon as reduced motion is switched on', () => {
		vi.useFakeTimers({
			toFake: ['requestAnimationFrame', 'cancelAnimationFrame'],
		})
		try {
			preference.reducedMotion = false
			const sut = new AmbientGlowCustomAttribute()
			sut.attached()
			const drawsInAFrame = (): number => {
				draws = 0
				vi.advanceTimersToNextFrame()
				return draws
			}
			expect(drawsInAFrame()).toBeGreaterThan(0)

			preference.reducedMotion = true
			;(sut as any).reducedMotionChanged()
			expect(drawsInAFrame()).toBe(0)
			// Neither the opening moving away nor the page's return starts it.
			sut.resting = false
			;(sut as any).restingChanged()
			document.dispatchEvent(new Event('visibilitychange'))
			expect(drawsInAFrame()).toBe(0)

			preference.reducedMotion = false
			;(sut as any).reducedMotionChanged()
			expect(drawsInAFrame()).toBeGreaterThan(0)
			sut.detaching()
		} finally {
			vi.useRealTimers()
		}
	})

	it('does not move while it rests, and goes on afterwards', () => {
		vi.useFakeTimers({
			toFake: ['requestAnimationFrame', 'cancelAnimationFrame'],
		})
		try {
			preference.reducedMotion = false
			const sut = new AmbientGlowCustomAttribute()
			sut.resting = true
			sut.attached()
			// The motes are there, for the moment the cover moves away.
			expect(draws).toBeGreaterThan(0)
			draws = 0
			vi.advanceTimersToNextFrame()
			expect(draws).toBe(0)

			sut.resting = false
			;(sut as any).restingChanged()
			vi.advanceTimersToNextFrame()
			expect(draws).toBeGreaterThan(0)

			sut.resting = true
			;(sut as any).restingChanged()
			draws = 0
			vi.advanceTimersToNextFrame()
			expect(draws).toBe(0)
			sut.detaching()
		} finally {
			vi.useRealTimers()
		}
	})

	it("draws in the brand's magenta and lime", () => {
		document.documentElement.style.setProperty(
			'--color-brand-accent',
			'oklch(82% 0.22 140deg)',
		)
		document.body.append(canvas)
		new AmbientGlowCustomAttribute().attached()
		canvas.remove()
		expect(stops[0]).toBe('oklch(65% 0.28 350deg)')
		expect(stops[2]).toBe('oklch(82% 0.22 140deg)')
	})
})

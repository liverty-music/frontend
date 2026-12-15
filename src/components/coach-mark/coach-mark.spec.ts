import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Uses DI Unit test pattern (vi.mock) instead of createFixture for consistency
// with other Layer 2 component tests that depend on browser-only APIs (popover,
// View Transitions, CSS Anchor Positioning). The coach-mark component itself
// uses all three in its highlight() method.
vi.mock('aurelia', async (importOriginal) => {
	const actual = await importOriginal<typeof import('aurelia')>()
	return {
		...actual,
		resolve: vi.fn((token: unknown) => {
			if (token === actual.ILogger) return fakeLogger
			return fakeOnboarding
		}),
		bindable: actual.bindable,
	}
})

import { CoachMark } from './coach-mark'

const fakeLogger = {
	debug: vi.fn(),
	info: vi.fn(),
	warn: vi.fn(),
	error: vi.fn(),
	scopeTo: vi.fn(() => fakeLogger),
}

const fakeOnboarding = {}

describe('CoachMark', () => {
	let sut: CoachMark

	beforeEach(() => {
		sut = new CoachMark()
	})

	afterEach(() => {
		vi.restoreAllMocks()
	})

	it('is not visible until its target is found', () => {
		expect(sut.visible).toBe(false)
	})

	describe('keyboard handler', () => {
		it('invokes onTap on Enter key', () => {
			const tapSpy = vi.fn()
			sut.onTap = tapSpy

			const event = new KeyboardEvent('keydown', { key: 'Enter' })
			vi.spyOn(event, 'preventDefault')
			sut.onKeydown(event)

			expect(tapSpy).toHaveBeenCalledOnce()
			expect(event.preventDefault).toHaveBeenCalled()
		})

		it('invokes onTap on Space key', () => {
			const tapSpy = vi.fn()
			sut.onTap = tapSpy

			const event = new KeyboardEvent('keydown', { key: ' ' })
			sut.onKeydown(event)

			expect(tapSpy).toHaveBeenCalledOnce()
		})

		it('ignores other keys', () => {
			const tapSpy = vi.fn()
			sut.onTap = tapSpy

			sut.onKeydown(new KeyboardEvent('keydown', { key: 'Escape' }))

			expect(tapSpy).not.toHaveBeenCalled()
		})
	})

	describe('target click', () => {
		it('invokes onTap and prevents default', () => {
			const tapSpy = vi.fn()
			sut.onTap = tapSpy

			const event = new Event('click')
			vi.spyOn(event, 'preventDefault')
			vi.spyOn(event, 'stopPropagation')

			sut.onTargetClick(event)

			expect(event.preventDefault).toHaveBeenCalled()
			expect(event.stopPropagation).toHaveBeenCalled()
			expect(tapSpy).toHaveBeenCalledOnce()
		})
	})

	// @spec components/infrastructure/fan/web/global/coach-mark "Escape closes the coach mark"
	describe('Escape (a keyboard or switch user has no tap outside)', () => {
		let target: HTMLElement

		beforeEach(() => {
			target = document.createElement('a')
			target.id = 'cm-escape-target'
			document.body.append(target)
			// jsdom lays nothing out; give the target a box so it counts as shown.
			vi.spyOn(target, 'getBoundingClientRect').mockReturnValue({
				width: 40,
				height: 40,
			} as DOMRect)
			sut.targetSelector = '#cm-escape-target'
		})

		afterEach(() => {
			void sut.detaching()
			target.remove()
		})

		it('asks to be taken away on Escape while shown', () => {
			const dismissSpy = vi.fn()
			sut.onDismiss = dismissSpy
			sut.attached()
			expect(sut.visible).toBe(true)

			document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))

			expect(dismissSpy).toHaveBeenCalledOnce()
		})

		// @spec components/infrastructure/fan/web/global/coach-mark "A screen reader reads the tip at the target"
		it('describes the target with the tip while shown, and stops once it has gone', () => {
			target.setAttribute('aria-describedby', 'own-hint')
			sut.attached()
			expect(target.getAttribute('aria-describedby')).toBe(
				`own-hint ${sut.messageId}`,
			)

			void sut.detaching()
			expect(target.getAttribute('aria-describedby')).toBe('own-hint')
		})

		it('ignores other keys, and Escape once it has gone', () => {
			const dismissSpy = vi.fn()
			sut.onDismiss = dismissSpy
			sut.attached()

			document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab' }))
			expect(dismissSpy).not.toHaveBeenCalled()

			void sut.detaching()
			document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
			expect(dismissSpy).not.toHaveBeenCalled()
		})
	})

	describe('light-dismiss (pointerdown outside the coach mark)', () => {
		type Handler = { onOutsidePointerDown: (e: PointerEvent) => void }
		const fire = (target: Node) =>
			(sut as unknown as Handler).onOutsidePointerDown({
				target,
			} as unknown as PointerEvent)

		it('invokes onDismiss on an outside pointerdown', () => {
			const dismissSpy = vi.fn()
			sut.onDismiss = dismissSpy
			sut.visible = true
			sut.overlayEl = document.createElement('div') // contains nothing

			fire(document.createElement('div'))

			expect(dismissSpy).toHaveBeenCalledOnce()
		})

		it('does not dismiss when the pointerdown is inside the coach mark', () => {
			const dismissSpy = vi.fn()
			sut.onDismiss = dismissSpy
			sut.visible = true
			const overlay = document.createElement('div')
			const inside = document.createElement('div')
			overlay.appendChild(inside)
			sut.overlayEl = overlay

			fire(inside)

			expect(dismissSpy).not.toHaveBeenCalled()
			expect(sut.visible).toBe(true)
		})

		it('does not throw when onDismiss is undefined', () => {
			sut.onDismiss = undefined
			sut.overlayEl = document.createElement('div')
			expect(() => fire(document.createElement('div'))).not.toThrow()
		})
	})

	describe('selector reactivity', () => {
		// An empty target selector returns early, before any DOM anchoring.
		it('looks again when the selector changes', () => {
			sut.targetSelector = ''

			expect(() => sut.targetSelectorChanged()).not.toThrow()
			expect(sut.visible).toBe(false)
		})
	})
})

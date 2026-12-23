import { queueTask } from 'aurelia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ViewTransitionService } from './view-transition-service'

const root = document.documentElement

/** A View Transition whose `finished` the test settles by hand. */
function fakeTransition(change: () => void | Promise<void>) {
	let finish!: () => void
	const finished = new Promise<void>((resolve) => {
		finish = resolve
	})
	const updateCallbackDone = Promise.resolve(change())
	return {
		transition: {
			ready: Promise.resolve(),
			finished,
			updateCallbackDone,
		},
		finish,
	}
}

describe('ViewTransitionService', () => {
	const original = document.startViewTransition
	let transitions: ViewTransitionService

	beforeEach(() => {
		transitions = new ViewTransitionService()
	})

	afterEach(() => {
		Object.assign(document, { startViewTransition: original })
		root.classList.remove('vt-suppress-root')
	})

	it('makes the edit at once where there are no View Transitions', async () => {
		Object.assign(document, { startViewTransition: undefined })
		let made = false
		await transitions.run(() => {
			made = true
		})
		expect(made).toBe(true)
		expect(root.classList).not.toContain('vt-suppress-root')
	})

	it('holds the root cross-fade off until its transition ends', async () => {
		const settle: Array<() => void> = []
		Object.assign(document, {
			startViewTransition: (change: () => void) => {
				const { transition, finish } = fakeTransition(change)
				settle.push(finish)
				return transition
			},
		})
		await transitions.run(() => {})
		expect(root.classList).toContain('vt-suppress-root')
		settle[0]()
		await Promise.resolve()
		await Promise.resolve()
		expect(root.classList).not.toContain('vt-suppress-root')
	})

	it('keeps the class while a newer transition runs after one is skipped', async () => {
		const settle: Array<() => void> = []
		Object.assign(document, {
			startViewTransition: (change: () => void) => {
				const { transition, finish } = fakeTransition(change)
				settle.push(finish)
				return transition
			},
		})
		await transitions.run(() => {})
		await transitions.run(() => {})
		// The first is skipped by the second and finishes first.
		settle[0]()
		await Promise.resolve()
		await Promise.resolve()
		expect(root.classList).toContain('vt-suppress-root')
		settle[1]()
		await Promise.resolve()
		await Promise.resolve()
		expect(root.classList).not.toContain('vt-suppress-root')
	})

	it("ends its edit once Aurelia's queued writes are done, however slow", async () => {
		Object.assign(document, {
			startViewTransition: (change: () => void) =>
				fakeTransition(change).transition,
		})
		const written: string[] = []
		await transitions.run(() => {
			queueTask(() => {
				// Over the 100 ms a synchronous flush allows, with more to write.
				const until = performance.now() + 120
				while (performance.now() < until);
				written.push('slow')
			})
			queueTask(() => {
				written.push('rest')
			})
		})
		expect(written).toEqual(['slow', 'rest'])
	})

	it('marks what moves before the old snapshot and unmarks it at the end', async () => {
		const marks = { set: vi.fn(), clear: vi.fn() }
		let finish!: () => void
		Object.assign(document, {
			startViewTransition: (change: () => void) => {
				expect(marks.set).toHaveBeenCalledOnce()
				const fake = fakeTransition(change)
				finish = fake.finish
				return fake.transition
			},
		})
		await transitions.run(() => {}, marks)
		expect(marks.clear).not.toHaveBeenCalled()
		finish()
		await Promise.resolve()
		await Promise.resolve()
		expect(marks.clear).toHaveBeenCalledOnce()
	})
})

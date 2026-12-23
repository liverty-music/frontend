import { createFixture } from '@aurelia/testing'
import { resolve } from 'aurelia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { FloatingControlCustomAttribute } from '../../src/custom-attributes/floating-control'
import { CLEARANCE_PROPERTY } from '../../src/services/bottom-clearance'
import { IDockSlot } from '../../src/services/dock-slot'

// jsdom lays nothing out: each control's box is named by its `data-top` and
// `data-height`, and the resize observer is driven by hand.
let resized: () => void
const observed = new Set<Element>()

class FakeResizeObserver {
	constructor(callback: () => void) {
		resized = callback
	}
	observe(target: Element): void {
		observed.add(target)
	}
	disconnect(): void {
		observed.clear()
	}
}

const published = () =>
	document.documentElement.style.getPropertyValue(CLEARANCE_PROPERTY)

beforeEach(() => {
	vi.stubGlobal('ResizeObserver', FakeResizeObserver)
	vi.stubGlobal('innerHeight', 800)
	vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(
		function (this: Element) {
			const { top, height } = (this as HTMLElement).dataset
			return { top: Number(top ?? 0), height: Number(height ?? 0) } as DOMRect
		},
	)
})

afterEach(() => {
	vi.restoreAllMocks()
	vi.unstubAllGlobals()
})

describe('floating-control', () => {
	it('publishes the distance to the highest top edge among the controls that take room', async () => {
		const fixture = await createFixture
			.component(
				class App {
					tile = true
				},
			)
			.html(
				`<div floating-control data-top="700" data-height="0"></div>
				<div floating-control data-top="650" data-height="80"></div>
				<div if.bind="tile" floating-control data-top="600" data-height="60"></div>`,
			)
			.deps(FloatingControlCustomAttribute)
			.build().started
		resized()
		expect(published()).toBe('200px')

		// The tile goes: the next highest control sets the clearance.
		fixture.component.tile = false
		await Promise.resolve()
		expect(published()).toBe('150px')

		await fixture.stop(true)
		expect(published()).toBe('')
	})

	it('measures again when an ancestor resizes and moves the control', async () => {
		const fixture = await createFixture
			.component(class App {})
			.html(
				'<main><div floating-control data-top="600" data-height="60"></div></main>',
			)
			.deps(FloatingControlCustomAttribute)
			.build().started
		expect(observed).toContain(fixture.getBy('main'))

		;(fixture.getBy('main > div') as HTMLElement).dataset.top = '500'
		resized()
		expect(published()).toBe('300px')
		await fixture.stop(true)
		expect(observed.size).toBe(0)
	})

	it('publishes nothing while no control takes room', async () => {
		const fixture = await createFixture
			.component(class App {})
			.html('<div floating-control data-top="700" data-height="0"></div>')
			.deps(FloatingControlCustomAttribute)
			.build().started
		resized()

		expect(published()).toBe('')
		await fixture.stop(true)
	})
})

describe('the dock', () => {
	it('takes a control a route portals into it', async () => {
		const fixture = await createFixture
			.component(
				class App {
					dock = resolve(IDockSlot)
					editing = false
				},
			)
			.html(
				`<div class="app-dock" ref="dock.element"></div>
				<main><div if.bind="editing && dock.element" portal="target.bind: dock.element" class="done">Done</div></main>`,
			)
			.build().started
		const dock = fixture.getBy('.app-dock')

		fixture.component.editing = true
		await Promise.resolve()
		expect(dock.querySelector('.done')).not.toBeNull()
		expect(fixture.queryBy('main .done')).toBeNull()

		fixture.component.editing = false
		await Promise.resolve()
		expect(dock.childElementCount).toBe(0)
		await fixture.stop(true)
	})
})

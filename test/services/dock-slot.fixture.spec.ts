import { createFixture } from '@aurelia/testing'
import { resolve } from 'aurelia'
import { describe, expect, it } from 'vitest'

import { IDockSlot } from '../../src/services/dock-slot'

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

import { createFixture } from '@aurelia/testing'
import { describe, expect, it } from 'vitest'

/**
 * artist-bubbles reads a cancelled `artist-selected` event as "keep the
 * bubble", and the discovery route's handler is async. That works only while
 * a `.trigger` binding leaves an event alone unless its handler cancels it,
 * which Aurelia's listener options decide.
 */
describe('artist-selected through a .trigger binding', () => {
	async function tap(atLimit: boolean): Promise<boolean> {
		const { getBy, stop } = await createFixture(
			'<div artist-selected.trigger="onArtistSelected($event)"></div>',
			class {
				public async onArtistSelected(event: Event): Promise<void> {
					if (atLimit) event.preventDefault()
				}
			},
		).started
		const notCancelled = getBy('div').dispatchEvent(
			new CustomEvent('artist-selected', { cancelable: true }),
		)
		await stop(true)
		return notCancelled
	}

	it('lets the field take the bubble when the async handler does not cancel', async () => {
		await expect(tap(false)).resolves.toBe(true)
	})

	it('keeps the bubble when the handler cancels before its first await', async () => {
		await expect(tap(true)).resolves.toBe(false)
	})
})

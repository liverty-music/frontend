import {
	defineAureliaStory,
	type Meta,
	type StoryObj,
} from '@aurelia/storybook'
import { expect } from 'storybook/test'

/**
 * A story lets go of the focus once it has run (`.storybook/release-focus.ts`):
 * without that, Chromium can abort the whole browser run. The two stories run
 * in order; the second reads whether the first was asked to let go. The focus
 * itself cannot be read afterwards, because removing the story drops it too.
 * Run alone, or in the Storybook UI (where nothing is released), the second has
 * nothing to check and passes.
 */
const meta: Meta = { title: 'Foundations/StoryFocus' }

export default meta
type Story = StoryObj

/** `undefined` until the first story has taken the focus under Vitest. */
let released: boolean | undefined

export const TakesFocus: Story = {
	render: () =>
		defineAureliaStory({ template: '<button type="button">Focus</button>' }),
	play: async ({ canvasElement }) => {
		const button = canvasElement.querySelector('button')
		if (!button) throw new Error('no button')
		button.focus()
		await expect(button).toHaveFocus()
		released = import.meta.env.MODE === 'test' ? false : undefined
		button.blur = () => {
			released = true
			HTMLElement.prototype.blur.call(button)
		}
	},
}

export const ReleasedIt: Story = {
	render: () => defineAureliaStory({ template: '<p>Released</p>' }),
	play: async () => {
		await expect(released).not.toBe(false)
	},
}

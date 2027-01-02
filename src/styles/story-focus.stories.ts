import {
	defineAureliaStory,
	type Meta,
	type StoryObj,
} from '@aurelia/storybook'
import { expect } from 'storybook/test'

/**
 * A story can move the focus without Chromium aborting the whole browser run
 * (`.storybook/release-focus.ts`). A failure here ends the run with "Browser
 * connection was closed".
 *
 * `TakesFocus` and `ReleasedIt` run in order; the second reads whether the first
 * was asked to let go. The focus itself cannot be read afterwards, because
 * removing the story drops it too. Run alone, or in the Storybook UI (where
 * nothing is released), the second has nothing to check and passes.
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

const frame = (): Promise<unknown> =>
	new Promise((resolve) => requestAnimationFrame(resolve))

/**
 * Focuses the first button, adds a snap area, lets a frame show it and changes
 * the focus. Reads no layout in between, and focuses no text field, for which
 * Chromium reads the layout by itself: either would hide the abort. Something
 * else can read it too (about one time in four), so it does this five times.
 */
const changeFocusAfterNewSnapArea = async (
	canvasElement: HTMLElement,
	change: (first: HTMLElement, second: HTMLElement) => void,
): Promise<void> => {
	const [first, second] = canvasElement.querySelectorAll('button')
	const area = canvasElement.querySelector<HTMLElement>('[data-area]')
	if (!first || !second || !area) throw new Error('the story is incomplete')
	for (let round = 0; round < 5; round++) {
		area.style.scrollSnapAlign = 'none'
		first.focus()
		await frame()
		await frame()
		area.style.scrollSnapAlign = 'start'
		await frame()
		await frame()
		change(first, second)
	}
}

const snapContainer = (): ReturnType<typeof defineAureliaStory> =>
	defineAureliaStory({
		template: `
			<div style="block-size: 100px; overflow-y: auto; scroll-snap-type: y mandatory">
				<div data-area style="block-size: 100px"></div>
				<div style="block-size: 100px; scroll-snap-align: end">
					<button type="button">First</button>
					<button type="button">Second</button>
				</div>
			</div>`,
	})

export const FocusLeavesSnapContainer: Story = {
	render: snapContainer,
	play: async ({ canvasElement }) => {
		await changeFocusAfterNewSnapArea(canvasElement, (first) => first.blur())
		await expect(canvasElement.ownerDocument.body).toHaveFocus()
	},
}

export const FocusMovesInSnapContainer: Story = {
	render: snapContainer,
	play: async ({ canvasElement }) => {
		await changeFocusAfterNewSnapArea(canvasElement, (_first, second) =>
			second.focus(),
		)
		await expect(canvasElement.querySelectorAll('button')[1]).toHaveFocus()
	},
}

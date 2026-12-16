import {
	defineAureliaStory,
	type Meta,
	type StoryObj,
} from '@aurelia/storybook'
import { expect } from 'storybook/test'
import { ActionMenuItem } from './action-menu-item'

const meta = {
	title: 'Components/ActionMenuItem',
	component: ActionMenuItem,
} satisfies Meta<typeof ActionMenuItem>

export default meta
type Story = StoryObj<typeof meta>

const ACTION = {
	id: 'beam',
	labelKey: 'actionMenu.beam',
	icon: 'info',
	kind: 'toggle',
	invoke: () => undefined,
}

/** One arc item, with room on the left for its label. */
const render =
	(active: boolean, pressed: boolean | null): Story['render'] =>
	() =>
		defineAureliaStory({
			template: `
				<div style="padding-inline-start: 8rem">
					<action-menu-item action.bind="action" active.bind="active" pressed.bind="pressed"></action-menu-item>
				</div>
			`,
			props: { action: ACTION, active, pressed },
			register: [ActionMenuItem],
		})

const item = (root: HTMLElement) =>
	root.querySelector('.fab-item') as HTMLButtonElement

/** Off: the menu surface, a 48 px circle, its label beside it. */
export const Default = {
	render: render(false, false),
	play: async ({ canvasElement }) => {
		const button = item(canvasElement)
		await expect(button.getBoundingClientRect().width).toBe(48)
		await expect(button.getAttribute('aria-pressed')).toBe('false')
		const label = button.querySelector('.fab-item-label') as Element
		await expect(label.getBoundingClientRect().right).toBeLessThanOrEqual(
			button.getBoundingClientRect().left,
		)
	},
} satisfies Story

/** On: the filled primary container (a pressed toggle). */
export const Pressed = {
	render: render(true, true),
	play: async ({ canvasElement }) => {
		const button = item(canvasElement)
		await expect(button.getAttribute('aria-pressed')).toBe('true')
		await expect(button.dataset.active).toBe('true')
	},
} satisfies Story

/** A command has no pressed state: no `aria-pressed` at all. */
export const Command = {
	render: render(false, null),
	play: async ({ canvasElement }) => {
		await expect(item(canvasElement).hasAttribute('aria-pressed')).toBe(false)
	},
} satisfies Story

/** High on the arc: the label sits diagonally above the icon, on one line. */
export const Raised = {
	render: () =>
		defineAureliaStory({
			template: `
				<div style="padding-inline-start: 8rem; padding-block-start: 3rem">
					<action-menu-item action.bind="action" raised.bind="true"></action-menu-item>
				</div>
			`,
			props: { action: ACTION },
			register: [ActionMenuItem],
		}),
	play: async ({ canvasElement }) => {
		const button = item(canvasElement)
		const label = button.querySelector('.fab-item-label') as Element
		const icon = button.getBoundingClientRect()
		const box = label.getBoundingClientRect()
		await expect(box.right).toBeLessThan(icon.left + icon.width / 2)
		await expect(box.bottom).toBeLessThan(icon.top + icon.height / 2)
		await expect(box.height).toBeLessThan(2 * 20)
	},
} satisfies Story

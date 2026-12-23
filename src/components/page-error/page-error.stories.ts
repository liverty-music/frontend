import {
	defineAureliaStory,
	type Meta,
	type StoryObj,
} from '@aurelia/storybook'
import { expect, fn, userEvent, within } from 'storybook/test'

import { expectScreenshot } from '../../../.storybook/screenshot'
import { PageError } from './page-error'

const meta = {
	title: 'Components/PageError',
	component: PageError,
	argTypes: {
		heading: {
			control: 'text',
			description: 'Optional title, already translated from the catalog.',
		},
		message: {
			control: 'text',
			description:
				"The caller's message, already translated from the catalog. The error's own text is never shown.",
		},
	},
	args: {
		message: 'ライブの読み込みに失敗しました',
	},
} satisfies Meta<typeof PageError>

export default meta
type Story = StoryObj<typeof meta>

// No retry callback and no slotted action → no button.
export const Default = {
	play: async ({ canvasElement }) => {
		const canvas = within(canvasElement)
		await expect(canvas.getByRole('alert')).toHaveTextContent(
			'ライブの読み込みに失敗しました',
		)
		await expect(canvas.queryByRole('button')).not.toBeInTheDocument()
		await expectScreenshot(canvasElement, 'page-error-default')
	},
} satisfies Story

// With a retry callback the button renders, labelled from the catalog, and
// invokes the action on click.
export const WithRetry = {
	args: {
		retryAction: fn(),
	},
	play: async ({ args, canvasElement }) => {
		const canvas = within(canvasElement)
		const retry = canvas.getByRole('button', { name: '再試行' })
		await userEvent.click(retry)
		await expect(args.retryAction).toHaveBeenCalledOnce()
	},
} satisfies Story

/** A screen with its own heading and action, in place of the retry button. */
export const HeadingAndAction = {
	globals: { viewport: { value: 'mobile1' } },
	render: () =>
		defineAureliaStory({
			template: `
				<page-error heading="読み込めませんでした" message="通信状況を確認してから、もう一度お試しください。">
					<button type="button" class="[ button ] [ state-layer ]" data-variant="outlined">もう一度読み込む</button>
				</page-error>`,
			register: [PageError],
		}),
	play: async ({ canvasElement }) => {
		// @spec components/infrastructure/fan/web/global/ui-primitives "A screen that fails to load"
		const canvas = within(canvasElement)
		const alert = canvas.getByRole('alert')
		const title = canvas.getByRole('heading', { name: '読み込めませんでした' })
		const action = canvas.getByRole('button', { name: 'もう一度読み込む' })
		await expect(canvas.getAllByRole('button')).toHaveLength(1)
		const middle = (el: Element) => {
			const box = el.getBoundingClientRect()
			return box.left + box.width / 2
		}
		for (const part of [title, action]) {
			await expect(Math.abs(middle(part) - middle(alert))).toBeLessThanOrEqual(
				1,
			)
		}
		await expect(action.getBoundingClientRect().top).toBeGreaterThan(
			title.getBoundingClientRect().bottom,
		)
	},
} satisfies Story

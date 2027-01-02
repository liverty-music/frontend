import {
	defineAureliaStory,
	type Meta,
	type StoryObj,
} from '@aurelia/storybook'
import { Code, ConnectError } from '@connectrpc/connect'
import { expect, waitFor, within } from 'storybook/test'

import { findOverflow } from '../../../.storybook/fits-screen'
import { atEveryPhoneWidthAndLanguage } from '../../../.storybook/phone-widths'
import { expectScreenshot } from '../../../.storybook/screenshot'
import { atWidth } from '../../../.storybook/viewport'
import { type ActionFailure, actionFailure } from '../../failure/action-failure'
import ja from '../../locales/ja/translation.json'
import { FailureNote } from './failure-note'

const meta = {
	title: 'Components/FailureNote',
	component: FailureNote,
} satisfies Meta<typeof FailureNote>

export default meta
type Story = StoryObj<typeof meta>

/** The note beside the button that was pressed, as a sheet lays them out. */
const beside = (failure: ActionFailure | null) =>
	defineAureliaStory({
		template: `
			<div lang="ja" class="[ stack ]" style="padding: 1rem">
				<failure-note failure.bind="failure"></failure-note>
				<button type="button" class="[ button ] [ state-layer ]" t="displayName.save"></button>
			</div>`,
		props: { failure },
		register: [FailureNote],
	})

/** What could not be done and, below it, why. */
export const WithReason = {
	render: () =>
		beside(
			actionFailure(
				'displayName.saveFailed',
				new ConnectError('down', Code.Internal),
			),
		),
	play: async ({ canvasElement }) => {
		const canvas = within(canvasElement)
		const note = await waitFor(() => canvas.getByRole('alert'))
		await expect(note).toHaveTextContent(ja.displayName.saveFailed)
		const reason = canvas.getByText(ja.failure.service.reason)
		const what = canvas.getByText(ja.displayName.saveFailed)
		await expect(reason.getBoundingClientRect().top).toBeGreaterThanOrEqual(
			what.getBoundingClientRect().bottom,
		)
		await atEveryPhoneWidthAndLanguage(
			canvasElement.querySelector('failure-note') as HTMLElement,
			async () => {
				await expect(findOverflow()).toEqual([])
			},
		)
		await atWidth(360, async () => {
			await expectScreenshot(canvasElement, 'failure-note')
		})
	},
} satisfies Story

/** A refusal the operation knows: its one line is the reason. */
export const OneLine = {
	render: () => beside(actionFailure('displayName.saveFailed')),
	play: async ({ canvasElement }) => {
		const canvas = within(canvasElement)
		const note = await waitFor(() => canvas.getByRole('alert'))
		await expect(note.textContent?.trim()).toBe(ja.displayName.saveFailed)
	},
} satisfies Story

/** Nothing failed: the note takes no room, and no gap, above the button. */
export const Nothing = {
	render: () => beside(null),
	play: async ({ canvasElement }) => {
		const canvas = within(canvasElement)
		const button = canvas.getByRole('button')
		await expect(canvas.queryByRole('alert')).not.toBeInTheDocument()
		const stack = button.parentElement as HTMLElement
		await expect(
			button.getBoundingClientRect().top - stack.getBoundingClientRect().top,
		).toBe(16)
	},
} satisfies Story

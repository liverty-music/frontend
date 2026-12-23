import {
	defineAureliaStory,
	type Meta,
	type StoryObj,
} from '@aurelia/storybook'
import { expect, userEvent, within } from 'storybook/test'

import { EntryForm } from './entry-form'

// The two steps that lottery and resale entries share: how many tickets, then
// the name and the phone number. The copy is the page's (`i18nNs`); the form
// draws the step it is asked for and tells the page where the fan goes next.

const meta = {
	title: 'Components/EntryForm',
	component: EntryForm,
} satisfies Meta<typeof EntryForm>

export default meta
type Story = StoryObj<typeof meta>

const form = (attrs: string) => () =>
	defineAureliaStory({
		template: `<div class="[ flow page entry-page ]"><section as-element="entry-form" class="[ entry-form entry-panel card ] [ flow ]" i18n-ns="newLotteryEntry" test-id="lottery-entry" ${attrs}></section></div>`,
		register: [EntryForm],
	})

/** Choosing the number of tickets: the options, the total and the one way on. */
export const Count = {
	render: form(
		'step="count" count-options.bind="[1, 2, 3, 4]" total-label="16,000"',
	),
	play: async ({ canvasElement }) => {
		const canvas = within(canvasElement)
		await expect(canvas.getByRole('combobox')).toBeInTheDocument()
		await expect(canvas.getAllByRole('option')).toHaveLength(4)
		await expect(canvas.getByTestId('lottery-entry-total')).toHaveTextContent(
			'16,000',
		)
		await expect(
			canvas.getByTestId('lottery-entry-to-personal-details'),
		).toBeEnabled()
	},
} satisfies Story

/** The form tells the page, with a DOM event, that the fan goes on. */
export const CountContinues = {
	render: () => {
		return defineAureliaStory({
			template:
				'<div class="[ flow page entry-page ]"><section as-element="entry-form" class="[ entry-form entry-panel card ] [ flow ]" i18n-ns="newLotteryEntry" test-id="lottery-entry" step="count" count-options.bind="[1, 2]" total-label="8,000"></section></div>',
			register: [EntryForm],
		})
	},
	play: async ({ canvasElement }) => {
		let heard = 0
		canvasElement.addEventListener('entry-continue', () => heard++)
		await userEvent.click(
			within(canvasElement).getByTestId('lottery-entry-to-personal-details'),
		)
		await expect(heard).toBe(1)
	},
} satisfies Story

/** The name and phone number: the continue button waits for a valid pair. */
export const PersonalDetails = {
	render: form('step="personal-details"'),
	// The step with the most text, drawn at the narrowest phone.
	globals: { viewport: { value: 'mobile1', isRotated: false } },
	play: async ({ canvasElement }) => {
		const canvas = within(canvasElement)
		await expect(canvas.getByTestId('lottery-entry-name')).toBeInTheDocument()
		await expect(canvas.getByTestId('lottery-entry-phone')).toBeInTheDocument()
		await expect(canvas.getByTestId('lottery-entry-to-payment')).toBeDisabled()
	},
} satisfies Story

export const PersonalDetailsValid = {
	render: form(
		'step="personal-details" full-name="山田 太郎" phone-number="090-1234-5678" is-valid.bind="true"',
	),
	play: async ({ canvasElement }) => {
		await expect(
			within(canvasElement).getByTestId('lottery-entry-to-payment'),
		).toBeEnabled()
	},
} satisfies Story

/** An invalid phone number is named in the field's error, which the field points at. */
export const PhoneInvalid = {
	render: form(
		'step="personal-details" phone-number="12" is-phone-invalid.bind="true"',
	),
	play: async ({ canvasElement }) => {
		const canvas = within(canvasElement)
		const phone = canvas.getByTestId('lottery-entry-phone')
		await expect(phone).toHaveAttribute('aria-invalid', 'true')
		await expect(phone).toHaveAccessibleDescription(/電話番号/)
		await expect(canvas.getByRole('alert')).toBeInTheDocument()
	},
} satisfies Story

/** A refusal from the server is read out where the fan is looking. */
export const WithMessage = {
	render: form(
		'step="count" count-options.bind="[1, 2]" total-label="8,000" message.bind="{ key: \'newLotteryEntry.count.continue\' }"',
	),
	play: async ({ canvasElement }) => {
		await expect(
			within(canvasElement).getByTestId('lottery-entry-message'),
		).toHaveAttribute('role', 'alert')
	},
} satisfies Story

/** While the page works, the buttons that go on wait. */
export const Busy = {
	render: form(
		'step="count" count-options.bind="[1, 2]" total-label="8,000" busy.bind="true"',
	),
	play: async ({ canvasElement }) => {
		await expect(
			within(canvasElement).getByTestId('lottery-entry-to-personal-details'),
		).toBeDisabled()
	},
} satisfies Story

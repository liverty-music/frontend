import {
	defineAureliaStory,
	type Meta,
	type StoryObj,
} from '@aurelia/storybook'
import { expect, fn, userEvent, within } from 'storybook/test'

import { TicketResaleConfirm } from './ticket-resale-confirm'

type Args = Partial<TicketResaleConfirm> & {
	/** The parent hears the fan's choice. */
	confirmed?: () => void
	cancelled?: () => void
}

const meta = {
	title: 'Routes/Tickets/TicketResaleConfirm',
	component: TicketResaleConfirm,
	argTypes: {
		eventTitle: { control: 'text' },
		price: { control: 'text', description: 'The sale price, formatted.' },
		fee: { control: 'text' },
		refund: { control: 'text' },
		deadline: { control: 'text', description: 'When listing closes.' },
		busy: { control: 'boolean', description: 'A listing call is in flight.' },
	},
	args: {
		eventTitle: 'ASIAN KUNG-FU GENERATION Tour 2026',
		price: '5,000',
		fee: '500',
		refund: '4,500',
		deadline: '11月20日(金) 14:30',
		busy: false,
	},
	globals: { viewport: { value: 'mobile1' } },
} satisfies Meta<Args>

export default meta
type Story = StoryObj<Args>

const render: Story['render'] = (args) =>
	defineAureliaStory({
		template: `<div style="inline-size: 288px">
			<ticket-resale-confirm
				class="[ flow ]"
				event-title.bind="eventTitle"
				price.bind="price"
				fee.bind="fee"
				refund.bind="refund"
				deadline.bind="deadline"
				busy.bind="busy"
				resale-confirm.trigger="confirmed()"
				resale-cancel.trigger="cancelled()"
			></ticket-resale-confirm>
		</div>`,
		props: args,
		register: [TicketResaleConfirm],
	})

/** What the fan reads before listing, with the conditions as a list. */
export const Terms = {
	tags: ['japanese'],
	args: { confirmed: fn(), cancelled: fn() },
	render,
	play: async ({ canvasElement, args }) => {
		// @spec components/infrastructure/fan/web/global/design-tokens "Resale terms before listing"
		const canvas = within(canvasElement)
		const list = canvas.getByRole('list')
		const items = within(list).getAllByRole('listitem')
		await expect(items).toHaveLength(5)
		await expect(getComputedStyle(list).listStyleType).toBe('disc')
		const sheet = list.closest('ticket-resale-confirm') as HTMLElement
		await expect(list.getBoundingClientRect().width).toBe(
			sheet.getBoundingClientRect().width,
		)
		for (const item of items) {
			await expect(getComputedStyle(item).opacity).toBe('1')
			await expect(item.textContent?.trim().length).toBeGreaterThan(0)
		}
		await expect(canvasElement).toHaveTextContent('4,500')
		// @spec components/infrastructure/fan/web/route/tickets "Terms shown before confirming"
		for (const term of [
			'ほかのファンが購入すると、購入時のカードに返金額が返金されます',
			'購入される保証はありません。売れなかったチケットはそのまま入場に使えます',
			'売れるか出品の受付が終わるまでは、出品を取り消せます',
			'購入されたチケットは入場に使えなくなります',
		]) {
			await expect(list).toHaveTextContent(term)
		}

		const [confirm, cancel] = canvas.getAllByRole('button')
		await userEvent.click(confirm)
		await userEvent.click(cancel)
		await expect(args.confirmed).toHaveBeenCalledOnce()
		await expect(args.cancelled).toHaveBeenCalledOnce()
	},
} satisfies Story

/** The listing is being made: neither choice can be taken. */
export const Busy = {
	args: { busy: true },
	render,
	play: async ({ canvasElement }) => {
		for (const button of within(canvasElement).getAllByRole('button'))
			await expect(button).toBeDisabled()
	},
} satisfies Story

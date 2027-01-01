import {
	defineAureliaStory,
	type Meta,
	type StoryObj,
} from '@aurelia/storybook'
import { expect, userEvent, waitFor, within } from 'storybook/test'

import { typefaceOf } from '../../../../.storybook/typeface'
import { TicketStage } from './ticket-stage'

// A flat 16:9 image, inline so the story needs no network.
const IMAGE = `data:image/svg+xml,${encodeURIComponent(
	'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 9"><rect width="16" height="9" fill="#345"/></svg>',
)}`

const meta = {
	title: 'Routes/Tickets/TicketStage',
	component: TicketStage,
	args: { coverUrl: '' },
	globals: { viewport: { value: 'mobile1', isRotated: false } },
} satisfies Meta<typeof TicketStage>

export default meta
type Story = StoryObj<typeof meta>

const render: Story['render'] = (args) =>
	defineAureliaStory({
		template: `<ticket-stage cover-url.bind="coverUrl" artist="米津玄師" title="Autumn Tour 2026" heading-id="stage-heading"></ticket-stage>
			<button type="button" data-testid="load" click.trigger="coverUrl = image">Load</button>`,
		props: { ...args, image: IMAGE },
		register: [TicketStage],
	})

const stage = (root: HTMLElement) =>
	root.querySelector('.ticket-stage') as HTMLElement

/** The cover arrives over the stage's skeleton once decoded. */
export const CoverArrives = {
	render,
	play: async ({ canvasElement }) => {
		// @spec components/infrastructure/fan/web/global/ui-primitives "Ticket image"
		const height = stage(canvasElement).getBoundingClientRect().height
		await userEvent.click(within(canvasElement).getByTestId('load'))
		const img = await waitFor(() => {
			const found = within(canvasElement).getByTestId('tickets-cover')
			if (found.dataset.state !== 'loaded') throw new Error('not decoded yet')
			return found
		})
		await expect(stage(canvasElement)).toHaveClass('skeleton')
		// The stage keeps its square corners, not the skeleton's.
		await expect(
			getComputedStyle(stage(canvasElement)).borderTopLeftRadius,
		).toBe('0px')
		await expect(getComputedStyle(img).transitionDuration).toBe('0.3s')
		await waitFor(() => expect(getComputedStyle(img).opacity).toBe('1'))
		await expect(stage(canvasElement).getBoundingClientRect().height).toBe(
			height,
		)
	},
} satisfies Story

/** The cover cannot be loaded: the lights and crowd stand alone, no skeleton. */
export const BrokenCover = {
	render,
	args: { coverUrl: 'data:image/png;base64,AAAA' },
	play: async ({ canvasElement }) => {
		await waitFor(() =>
			expect(within(canvasElement).queryByTestId('tickets-cover')).toBeNull(),
		)
		await expect(stage(canvasElement)).not.toHaveClass('skeleton')
		// @spec components/infrastructure/fan/web/global/design-tokens "Texts in the brand typeface"
		await expect(
			typefaceOf(within(canvasElement).getByTestId('tickets-event-artist')),
		).toBe('851 Makapop')
	},
} satisfies Story

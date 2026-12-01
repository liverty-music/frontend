import {
	defineAureliaStory,
	type Meta,
	type StoryObj,
} from '@aurelia/storybook'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import {
	clickPointer,
	hoverPointer,
	parkPointerAway,
} from '../../../../.storybook/gestures'
import type { ConcertPageConcert } from '../../concert/concert-page'
import {
	CODE_OPEN,
	TICKET_OPEN,
	TicketEvent,
	type TicketRow,
} from './ticket-event'

const EVENT: ConcertPageConcert = {
	id: 'event-1',
	seriesId: 'series-1',
	title: 'Autumn Tour 2026',
	description: '',
	coverUrl: '',
	performers: [{ id: 'a-1', name: '米津玄師', mbid: '' }],
	dateKey: '2026-11-20',
	date: new Date(2026, 10, 20),
	localDate: { year: 2026, month: 11, day: 20 },
	openTime: { hour: 17, minute: 30 },
	startTime: { hour: 18, minute: 30 },
	timeZone: 'Asia/Tokyo',
	venueName: 'Shibuya WWW',
	adminArea: 'JP-13',
	cancelled: false,
}

const row = (n: number, o: Partial<TicketRow> = {}): TicketRow => ({
	id: `ticket-${n}`,
	seatTypeName: 'S席',
	state: 'not-entered',
	stateLabel: '未入場',
	tone: 'positive',
	admitted: '',
	openLabel: `Autumn Tour 2026 のチケット ${n} をバーチャルチケットで見る`,
	...o,
})

const THREE = [row(1), row(2), row(3)]

const meta = {
	title: 'Routes/Tickets/TicketEvent',
	component: TicketEvent,
	argTypes: {
		offersCode: {
			control: 'boolean',
			description: 'Whether the entry QR code can be shown.',
		},
		language: {
			control: 'select',
			options: ['ja', 'en'],
			description: "The viewer's language, for the date and times.",
		},
	},
	args: {
		event: EVENT,
		headingId: 'tickets-event-event-1',
		rows: THREE,
		offersCode: true,
		language: 'ja',
	},
	// A phone's width: the rows and the details must fit it.
	globals: { viewport: { value: 'mobile1', isRotated: false } },
} satisfies Meta<typeof TicketEvent>

export default meta
type Story = StoryObj<typeof meta>

const render: Story['render'] = (args) =>
	defineAureliaStory({
		template: `<ticket-event
			event.bind="event"
			heading-id.bind="headingId"
			rows.bind="rows"
			offers-code.bind="offersCode"
			language.bind="language"
		></ticket-event>`,
		props: args,
		register: [TicketEvent],
	})

/** Three tickets of one event: the event block, the code button, then the rows. */
export const ThreeTickets = {
	render,
	play: async ({ canvasElement }) => {
		const canvas = within(canvasElement)
		// @spec components/infrastructure/fan/web/route/tickets "Fan opens their tickets"
		// @spec components/infrastructure/fan/web/route/tickets "The artist is named"
		const heading = canvas.getByRole('heading', { name: 'Autumn Tour 2026' })
		const artist = canvas.getByTestId('tickets-event-artist')
		await expect(artist).toHaveTextContent('米津玄師')
		await expect(
			heading.compareDocumentPosition(artist) &
				Node.DOCUMENT_POSITION_FOLLOWING,
		).toBeTruthy()
		await expect(canvas.getByTestId('event-date')).toHaveTextContent(
			'2026年11月20日(金)',
		)
		await expect(canvas.getByTestId('event-venue')).toHaveTextContent(
			'Shibuya WWW',
		)
		await expect(canvas.getByTestId('event-maps')).toBeVisible()
		await expect(canvas.getByTestId('add-to-calendar')).toBeVisible()
		const code = canvas.getByTestId('tickets-show-code')
		const rows = canvas.getAllByTestId('tickets-row')
		await expect(rows).toHaveLength(3)
		await expect(
			code.compareDocumentPosition(rows[0]) & Node.DOCUMENT_POSITION_FOLLOWING,
		).toBeTruthy()
		for (const r of rows) {
			await expect(r).toHaveTextContent('S席')
			await expect(r).toHaveTextContent('未入場')
		}

		// The row's button is named by its seat type and state, then the
		// ticket's position and the event's title.
		await expect(
			canvas.getByRole('button', {
				name: 'S席 未入場 Autumn Tour 2026 のチケット 2 をバーチャルチケットで見る',
			}),
		).toBeVisible()

		// A tap on a row opens that ticket; the code button opens the code.
		const opened: string[] = []
		let codes = 0
		canvasElement.addEventListener(TICKET_OPEN, (e) => {
			opened.push((e as CustomEvent<{ ticketId: string }>).detail.ticketId)
		})
		canvasElement.addEventListener(CODE_OPEN, () => {
			codes++
		})
		// A real pointer, so the tap lands where the row is drawn.
		if (await clickPointer(rows[1])) {
			await expect(opened).toEqual(['ticket-2'])
		}
		await userEvent.click(code)
		await expect(codes).toBe(1)
		await expect(opened.length).toBeLessThan(2)
	},
} satisfies Story

/** A pointer over a row shows the state layer of the row's button, which fills it. */
export const RowUnderPointer = {
	render,
	play: async ({ canvasElement }) => {
		// @spec components/infrastructure/fan/web/route/tickets "A ticket row answers a pointer"
		const row = within(canvasElement).getAllByTestId('tickets-row')[0]
		const button = row.querySelector('button')
		if (!button) throw new Error('no button')
		const rowBox = row.getBoundingClientRect()
		const buttonBox = button.getBoundingClientRect()
		await expect(buttonBox.width).toBe(rowBox.width)
		await expect(Math.abs(buttonBox.height - rowBox.height)).toBeLessThan(1.5)
		const layer = () => Number(getComputedStyle(button, '::before').opacity)
		await expect(layer()).toBe(0)
		if (!(await hoverPointer(row))) return
		await waitFor(() => expect(layer()).toBeGreaterThan(0))
		await parkPointerAway()
		await waitFor(() => expect(layer()).toBe(0))
	},
} satisfies Story

/** Each state a ticket can be in, with the admit time of an entered one. */
export const States = {
	render,
	args: {
		rows: [
			row(1),
			row(2, {
				state: 'entered',
				stateLabel: '入場済み',
				tone: 'neutral',
				admitted: '11月20日(金) 18:02',
			}),
			row(3, { state: 'listed', stateLabel: '出品中', tone: 'neutral' }),
			row(4, { state: 'resold', stateLabel: 'リセール済み', tone: 'neutral' }),
			row(5, { state: 'void', stateLabel: '無効', tone: 'neutral' }),
		],
	},
	play: async ({ canvasElement }) => {
		const rows = within(canvasElement).getAllByTestId('tickets-row')
		await expect(rows.map((r) => r.dataset.state)).toEqual([
			'not-entered',
			'entered',
			'listed',
			'resold',
			'void',
		])
		await expect(rows[1]).toHaveTextContent('11月20日(金) 18:02')
	},
} satisfies Story

/** Every ticket entered or void: no entry-code button. */
export const NoCode = {
	render,
	args: { offersCode: false },
	play: async ({ canvasElement }) => {
		await expect(
			within(canvasElement).queryByTestId('tickets-show-code'),
		).toBeNull()
	},
} satisfies Story

/** The event's details could not be read: the rows stay, the details go. */
export const UnknownEvent = {
	render,
	args: { event: null },
	play: async ({ canvasElement }) => {
		const canvas = within(canvasElement)
		await expect(canvas.getByRole('heading')).toHaveTextContent(
			'イベント情報を読み込めませんでした',
		)
		await expect(canvas.queryByTestId('tickets-event-artist')).toBeNull()
		await expect(canvas.queryByTestId('event-date')).toBeNull()
		await expect(canvas.getAllByTestId('tickets-row')).toHaveLength(3)
	},
} satisfies Story

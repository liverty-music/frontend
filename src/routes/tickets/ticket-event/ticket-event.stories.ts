import {
	defineAureliaStory,
	type Meta,
	type StoryObj,
} from '@aurelia/storybook'
import { Registration } from 'aurelia'
import { expect, userEvent, waitFor, within } from 'storybook/test'

import {
	clickPointer,
	hoverPointer,
	parkPointerAway,
} from '../../../../.storybook/gestures'
import { BusyOnClickCustomAttribute } from '../../../custom-attributes/busy-on-click'
import ja from '../../../locales/ja/translation.json'
import { IAuthService } from '../../../services/auth-service'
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
	line: 'タップして券を見る',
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
		eventCause: null,
		readAgain: async () => {},
		headingId: 'tickets-event-event-1',
		rows: THREE,
		offersCode: true,
		language: 'ja',
		nearness: { kind: 'days', days: 10 },
		moving: false,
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
			event-cause.bind="eventCause"
			read-again.bind="readAgain"
			heading-id.bind="headingId"
			rows.bind="rows"
			offers-code.bind="offersCode"
			language.bind="language"
			nearness.bind="nearness"
			moving.bind="moving"
		></ticket-event>`,
		props: args,
		register: [
			TicketEvent,
			BusyOnClickCustomAttribute,
			Registration.instance(IAuthService, { isAuthenticated: true }),
		],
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
			artist.compareDocumentPosition(heading) &
				Node.DOCUMENT_POSITION_FOLLOWING,
		).toBeTruthy()
		// The date is the largest text of the card after the artist's name.
		const size = (el: Element) =>
			Number.parseFloat(getComputedStyle(el).fontSize)
		const date = canvas.getByTestId('event-date')
		await expect(date).toHaveTextContent('11/20(金)')
		await expect(size(artist)).toBeGreaterThan(size(date))
		const others = [...canvasElement.querySelectorAll('.tickets-event *')]
			.filter((el) => el !== date && !artist.contains(el))
			.map(size)
		await expect(size(date)).toBeGreaterThan(Math.max(...others))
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
				name: 'S席 タップして券を見る 未入場 Autumn Tour 2026 のチケット 2 をバーチャルチケットで見る',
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
				line: '思い出を見る',
			}),
			row(3, {
				state: 'listed',
				stateLabel: '出品中',
				tone: 'neutral',
				line: '',
			}),
			row(4, {
				state: 'resold',
				stateLabel: 'リセール済み',
				tone: 'neutral',
				line: '',
			}),
			row(5, { state: 'void', stateLabel: '無効', tone: 'neutral', line: '' }),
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

/** A 1x1 image, so the cover needs no network. */
const COVER =
	'data:image/gif;base64,R0lGODlhAQABAIAAAHd3dwAAACH5BAAAAAAALAAAAAABAAEAAAICRAEAOw=='

const running = (el: Element | null) =>
	(el?.getAnimations() ?? []).filter((a) => a.playState === 'running').length

/**
 * The nearest event while Animation is on: the lights sweep, the crowd jumps,
 * the name shines, the label beats and the button glows.
 */
export const Moving = {
	render,
	args: { event: { ...EVENT, coverUrl: COVER }, moving: true },
	play: async ({ canvasElement }) => {
		const $ = (selector: string) => canvasElement.querySelector(selector)
		await waitFor(() =>
			expect($('.tickets-event')).toHaveAttribute('data-motion', 'running'),
		)
		await expect(
			within(canvasElement).getByTestId('tickets-cover'),
		).toBeTruthy()
		for (const part of [
			'.ticket-stage-beam',
			'.ticket-stage-crowd > span',
			'.ticket-stage-shine',
			'.ticket-stage-label',
		]) {
			await expect(running($(part))).toBeGreaterThan(0)
		}
		await expect(
			$('.tickets-event-code')?.getAnimations({ subtree: true }).length,
		).toBeGreaterThan(0)
	},
} satisfies Story

/** Any other card, or Animation off: nothing moves. */
export const Still = {
	render,
	play: async ({ canvasElement }) => {
		const card = canvasElement.querySelector('.tickets-event')
		await expect(card).toHaveAttribute('data-motion', 'off')
		await expect(card?.getAnimations({ subtree: true })).toHaveLength(0)
	},
} satisfies Story

/** No cover image: the name and title stand over the lights and the crowd. */
export const NoCover = {
	render,
	play: async ({ canvasElement }) => {
		// @spec components/infrastructure/fan/web/route/tickets "No cover image"
		const canvas = within(canvasElement)
		await expect(canvas.queryByTestId('tickets-cover')).toBeNull()
		await expect(canvas.getByTestId('tickets-event-artist')).toBeVisible()
		await expect(
			canvas.getByRole('heading', { name: 'Autumn Tour 2026' }),
		).toBeVisible()
		await expect(
			canvasElement.querySelectorAll('.ticket-stage-beam'),
		).toHaveLength(3)
		await expect(
			canvasElement.querySelectorAll('.ticket-stage-crowd > span').length,
		).toBeGreaterThan(0)
	},
} satisfies Story

/** A cover that cannot be loaded leaves the drawn stage. */
export const BrokenCover = {
	render,
	args: { event: { ...EVENT, coverUrl: 'data:image/gif;base64,broken' } },
	play: async ({ canvasElement }) => {
		await waitFor(() =>
			expect(within(canvasElement).queryByTestId('tickets-cover')).toBeNull(),
		)
	},
} satisfies Story

/** The day of the event: the label, and the button's wording. */
export const TheDay = {
	render,
	args: {
		nearness: { kind: 'today' },
		rows: [row(1, { line: '入口でQRを見せてね' })],
	},
	play: async ({ canvasElement }) => {
		await expect(
			within(canvasElement).getByTestId('tickets-countdown'),
		).toHaveTextContent('ついに当日!!')
	},
} satisfies Story

/** After entry: 参戦済み and the 入場済 stamp. */
export const Attended = {
	render,
	args: {
		offersCode: false,
		nearness: { kind: 'attended' },
		rows: [
			row(1, {
				state: 'entered',
				stateLabel: '入場済み',
				tone: 'neutral',
				admitted: '11月20日(金) 18:02',
				line: '思い出を見る',
			}),
		],
	},
	play: async ({ canvasElement }) => {
		const canvas = within(canvasElement)
		await expect(canvas.getByTestId('tickets-countdown')).toHaveTextContent(
			'参戦済み',
		)
		await expect(canvas.getByTestId('tickets-stamp')).toHaveTextContent(
			'入場済',
		)
	},
} satisfies Story

/** A long artist name wraps and the stage grows; nothing is cut off. */
export const LongNames = {
	render,
	args: {
		event: {
			...EVENT,
			title: 'Autumn Arena Tour 2026 "The Longest Night of the Year"',
			performers: [
				{ id: 'a-1', name: 'ずっと真夜中でいいのに。', mbid: '' },
				{ id: 'a-2', name: 'Official髭男dism', mbid: '' },
			],
		},
		moving: true,
	},
} satisfies Story

/** The event could not be read: why, with the code and the ticket still there. */
export const UnknownEventWithCause = {
	render,
	args: { event: null, eventCause: 'service', rows: [row(1)] },
	play: async ({ canvasElement }) => {
		const canvas = within(canvasElement)
		await expect(canvas.getByRole('alert')).toHaveTextContent(
			ja.failure.service.title,
		)
		// It fades in.
		const retry = canvas.getByRole('button', { name: ja.failure.retry })
		await waitFor(() => expect(retry).toBeVisible())
		await expect(canvas.getByTestId('tickets-show-code')).toBeEnabled()
		await expect(canvas.getAllByTestId('tickets-row')).toHaveLength(1)
	},
} satisfies Story

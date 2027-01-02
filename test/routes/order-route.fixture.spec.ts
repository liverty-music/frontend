import { I18nConfiguration } from '@aurelia/i18n'
import { tasksSettled } from '@aurelia/runtime'
import { createFixture } from '@aurelia/testing'
import { ArtistSchema } from '@buf/liverty-music_schema.bufbuild_es/liverty_music/entity/v1/artist_pb.js'
import { EventSchema } from '@buf/liverty-music_schema.bufbuild_es/liverty_music/entity/v1/event_pb.js'
import { OrderStatus } from '@buf/liverty-music_schema.bufbuild_es/liverty_music/entity/v1/order_pb.js'
import {
	PublishState,
	SeriesSchema,
} from '@buf/liverty-music_schema.bufbuild_es/liverty_music/entity/v1/series_pb.js'
import { TicketStatus } from '@buf/liverty-music_schema.bufbuild_es/liverty_music/entity/v1/ticket_pb.js'
import { create } from '@bufbuild/protobuf'
import { CustomElement, Registration } from 'aurelia'
import { describe, expect, it, vi } from 'vitest'

import type { ResolvedConcert } from '../../src/adapter/rpc/client/concert-client'
import {
	IConcertRpcClient,
	IOrderRpcClient,
	ITicketRpcClient,
} from '../../src/adapter/rpc/clients'
import { BusyOnClickCustomAttribute } from '../../src/custom-attributes/busy-on-click'
import en from '../../src/locales/en/translation.json'
import { OrderRoute } from '../../src/routes/order/order-route'
import { IAuthService } from '../../src/services/auth-service'
import { IUserStore } from '../../src/services/user-store'
import { orderOf, ticketOf } from '../helpers/entities'
import { createMockAuth } from '../helpers/mock-auth'

const ORDER_ID = 'order-7f3a'
const TICKET_IDS = ['ticket-91bc', 'ticket-d204']
const EVENT_ID = 'event-5e88'

function concert(
	overrides: { startTime?: boolean; cancelled?: boolean } = {},
): ResolvedConcert {
	const { startTime = true, cancelled = false } = overrides
	return {
		event: create(EventSchema, {
			id: { value: EVENT_ID },
			localDate: { value: { year: 2027, month: 3, day: 14 } },
			...(startTime
				? { startTime: { value: { hours: 18, minutes: 30 } } }
				: {}),
			listedVenueName: { value: '日本武道館' },
			venue: { timeZone: { value: 'Asia/Tokyo' } },
			publishState: cancelled ? PublishState.CANCELLED : PublishState.PUBLISHED,
		}),
		series: create(SeriesSchema, { title: { value: 'LOST CORNER' } }),
		artists: [
			create(ArtistSchema, {
				id: { value: 'artist-1' },
				name: { value: '米津玄師' },
			}),
		],
	}
}

async function renderOrder(
	options: {
		status?: OrderStatus
		ticketStatus?: TicketStatus
		get?: (eventId: string) => Promise<ResolvedConcert>
	} = {},
) {
	const {
		status = OrderStatus.PAID,
		ticketStatus = TicketStatus.ISSUED,
		get = async () => concert(),
	} = options
	const orderClient = {
		get: vi.fn(async () =>
			orderOf({
				id: { value: ORDER_ID },
				status,
				amount: BigInt(10000),
				currency: 'JPY',
			}),
		),
	}
	const ticketClient = {
		list: vi.fn(async () =>
			TICKET_IDS.map((id) =>
				ticketOf({
					id: { value: id },
					orderId: { value: ORDER_ID },
					eventId: { value: EVENT_ID },
					status: ticketStatus,
				}),
			),
		),
	}
	const concertClient = { get: vi.fn(get) }
	const fixture = await createFixture
		.html('<order-route></order-route>')
		.deps(
			I18nConfiguration.customize((options) => {
				options.initOptions = {
					lng: 'en',
					resources: { en: { translation: en } },
					interpolation: { escapeValue: false },
				}
			}),
			Registration.instance(IOrderRpcClient, orderClient),
			Registration.instance(ITicketRpcClient, ticketClient),
			Registration.instance(IConcertRpcClient, concertClient),
			Registration.instance(IUserStore, {
				current: undefined,
				currentLanguage: 'en',
			}),
			Registration.instance(
				IAuthService,
				createMockAuth({ isAuthenticated: true }),
			),
			BusyOnClickCustomAttribute,
			OrderRoute,
		)
		.build().started
	const vm = CustomElement.for<OrderRoute>(
		fixture.appHost.querySelector('order-route') as HTMLElement,
	).viewModel
	// The router calls `loading` when the route opens.
	vm.loading({ orderId: ORDER_ID })
	await vi.waitFor(() => expect(vm.step).toBe('loaded'))
	await tasksSettled()
	const text = () => fixture.appHost.textContent ?? ''
	const $ = (testId: string) =>
		fixture.appHost.querySelector<HTMLElement>(`[data-testid="${testId}"]`)
	const shown = async (testId: string) => {
		await vi.waitFor(() => expect($(testId)).not.toBeNull())
		await tasksSettled()
		return $(testId) as HTMLElement
	}
	return { fixture, orderClient, ticketClient, concertClient, text, $, shown }
}

function expectNoIds(text: string) {
	for (const id of [ORDER_ID, ...TICKET_IDS, EVENT_ID]) {
		expect(text).not.toContain(id)
	}
}

/** The payment card and both tickets, which never wait for the Event. */
function expectOrderShown(text: string) {
	expect(text).toContain('¥10,000')
	expect(text.match(/Issued/g)?.length).toBeGreaterThanOrEqual(2)
}

describe('OrderRoute (fixture)', () => {
	// @spec components/infrastructure/fan/web/global/i18n "English order screen"
	it("shows the order's and the ticket's status in English", async () => {
		const { fixture } = await renderOrder()

		const labels = [...fixture.appHost.querySelectorAll('.status-label')].map(
			(label) => label.textContent?.trim(),
		)
		expect(labels).toEqual(['Paid', 'Issued', 'Issued'])

		await fixture.stop(true)
	})

	// @spec components/infrastructure/fan/web/route/order "Paid order"
	it('names the Event of a paid order once and shows no id', async () => {
		const { fixture, concertClient, shown, text } = await renderOrder()

		const event = await shown('order-event')

		expect(concertClient.get).toHaveBeenCalledExactlyOnceWith(
			EVENT_ID,
			expect.any(AbortSignal),
		)
		expect(
			fixture.appHost.querySelectorAll('[data-testid="order-event"]'),
		).toHaveLength(1)
		for (const fact of [
			'米津玄師',
			'LOST CORNER',
			'March 14, 2027',
			'18:30',
			'日本武道館',
		]) {
			expect(event.textContent).toContain(fact)
		}
		expectNoIds(text())

		await fixture.stop(true)
	})

	// @spec components/infrastructure/fan/web/route/order "Refunded order of a cancelled Event"
	it('names the cancelled Event of a refunded order', async () => {
		const { fixture, shown } = await renderOrder({
			status: OrderStatus.REFUNDED,
			ticketStatus: TicketStatus.VOIDED,
			get: async () => concert({ cancelled: true }),
		})

		const event = await shown('order-event')

		for (const fact of [
			'米津玄師',
			'LOST CORNER',
			'March 14, 2027',
			'18:30',
			'日本武道館',
		]) {
			expect(event.textContent).toContain(fact)
		}

		await fixture.stop(true)
	})

	// @spec components/infrastructure/fan/web/route/order "Start time not known"
	it('shows the date and venue without a start time', async () => {
		const { fixture, shown } = await renderOrder({
			get: async () => concert({ startTime: false }),
		})

		const event = await shown('order-event')

		expect(event.textContent).toContain('March 14, 2027')
		expect(event.textContent).toContain('日本武道館')
		expect(event.textContent).not.toContain('START')

		await fixture.stop(true)
	})

	// @spec components/infrastructure/fan/web/route/order "Event still being read"
	it('shows the payment and tickets while the Event is being read', async () => {
		const { fixture, $, text } = await renderOrder({
			get: () => new Promise<ResolvedConcert>(() => {}),
		})

		expectOrderShown(text())
		expect($('order-event-loading')).not.toBeNull()
		expect($('order-event')).toBeNull()
		expectNoIds(text())

		await fixture.stop(true)
	})

	// @spec components/infrastructure/fan/web/route/order "Event cannot be read"
	it('says the Event could not be loaded and keeps the order', async () => {
		const { fixture, $, shown, text } = await renderOrder({
			get: async () => {
				throw new Error('unavailable')
			},
		})

		const message = await shown('order-event-unavailable')

		expect(message.textContent).toContain(en.order.event.unavailable)
		expect(message.textContent).toContain('Your device is fine.')
		expect(message.querySelector('button')?.textContent?.trim()).toBe(
			en.failure.retry,
		)
		expect($('order-event-loading')).toBeNull()
		expectOrderShown(text())
		expectNoIds(text())

		await fixture.stop(true)
	})

	it('keeps the reason while it tries again, and then shows the new one', async () => {
		let attempts = 0
		const { fixture, $, shown, text } = await renderOrder({
			get: async () => {
				attempts++
				throw attempts === 1
					? new TypeError('Failed to fetch')
					: new Error('unavailable')
			},
		})
		const message = await shown('order-event-unavailable')
		expect(message.textContent).toContain('The signal is weak')

		message.querySelector('button')?.click()
		await vi.waitFor(() => expect(attempts).toBe(2))
		await tasksSettled()
		expect($('order-event-loading')).toBeNull()
		expect($('order-event-unavailable')).toBe(message)

		await vi.waitFor(() =>
			expect(message.textContent).toContain('Your device is fine.'),
		)
		expectOrderShown(text())

		await fixture.stop(true)
	})

	// @spec components/infrastructure/fan/web/route/order "Trying again"
	it('reads only the Event again and shows it', async () => {
		let attempts = 0
		const {
			fixture,
			orderClient,
			ticketClient,
			concertClient,
			$,
			shown,
			text,
		} = await renderOrder({
			get: async () => {
				attempts++
				if (attempts === 1) throw new Error('unavailable')
				return concert()
			},
		})
		const message = await shown('order-event-unavailable')

		message.querySelector('button')?.click()
		const event = await shown('order-event')

		expect(event.textContent).toContain('LOST CORNER')
		expect($('order-event-unavailable')).toBeNull()
		expectOrderShown(text())
		expect(concertClient.get).toHaveBeenCalledTimes(2)
		expect(orderClient.get).toHaveBeenCalledOnce()
		expect(ticketClient.list).toHaveBeenCalledOnce()

		await fixture.stop(true)
	})
})

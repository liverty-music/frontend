import { I18nConfiguration } from '@aurelia/i18n'
import { tasksSettled } from '@aurelia/runtime'
import { createFixture } from '@aurelia/testing'
import {
	OrderSchema,
	OrderStatus,
} from '@buf/liverty-music_schema.bufbuild_es/liverty_music/entity/v1/order_pb.js'
import {
	TicketSchema,
	TicketStatus,
} from '@buf/liverty-music_schema.bufbuild_es/liverty_music/entity/v1/ticket_pb.js'
import { create } from '@bufbuild/protobuf'
import { CustomElement, Registration } from 'aurelia'
import { describe, expect, it, vi } from 'vitest'

import { IOrderRpcClient } from '../../src/adapter/rpc/client/order-client'
import { ITicketRpcClient } from '../../src/adapter/rpc/client/ticket-client'
import en from '../../src/locales/en/translation.json'
import { OrderRoute } from '../../src/routes/order/order-route'
import { IUserStore } from '../../src/services/user-store'

async function renderPaidOrder() {
	const order = create(OrderSchema, {
		id: { value: 'order-1' },
		status: OrderStatus.PAID,
		amount: BigInt(10000),
		currency: 'JPY',
	})
	const ticket = create(TicketSchema, {
		id: { value: 't-1' },
		orderId: { value: 'order-1' },
		eventId: { value: 'event-1' },
		status: TicketStatus.ISSUED,
	})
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
			Registration.instance(IOrderRpcClient, {
				get: vi.fn(async () => order),
			}),
			Registration.instance(ITicketRpcClient, {
				list: vi.fn(async () => [ticket]),
			}),
			Registration.instance(IUserStore, { current: undefined }),
			OrderRoute,
		)
		.build().started
	const vm = CustomElement.for<OrderRoute>(
		fixture.appHost.querySelector('order-route') as HTMLElement,
	).viewModel
	// The router calls `loading` when the route opens.
	vm.loading({ orderId: 'order-1' })
	await vi.waitFor(() => expect(vm.step).toBe('loaded'))
	await tasksSettled()
	return fixture
}

describe('OrderRoute (fixture)', () => {
	// @spec components/infrastructure/fan/web/global/i18n "English order screen"
	it("shows the order's and the ticket's status in English", async () => {
		const fixture = await renderPaidOrder()

		const labels = [...fixture.appHost.querySelectorAll('.status-label')].map(
			(label) => label.textContent?.trim(),
		)
		expect(labels).toEqual(['Paid', 'Issued'])

		await fixture.stop(true)
	})
})

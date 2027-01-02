/**
 * What the fan sees when the server gives a read no good answer. The order
 * screen reads through the real client and transport, so that the calls counted
 * are the ones that leave the app.
 */
import { I18nConfiguration } from '@aurelia/i18n'
import { tasksSettled } from '@aurelia/runtime'
import { createFixture } from '@aurelia/testing'
import { CustomElement, Registration } from 'aurelia'
import {
	afterEach,
	beforeAll,
	beforeEach,
	describe,
	expect,
	it,
	vi,
} from 'vitest'

import {
	IConcertRpcClient,
	ITicketRpcClient,
} from '../../src/adapter/rpc/clients'
import { IAppConfig } from '../../src/config/app-config'
import { setRpcTelemetrySink } from '../../src/lib/analytics/rpc-telemetry'
import en from '../../src/locales/en/translation.json'
import { OrderRoute } from '../../src/routes/order/order-route'
import { IAuthService } from '../../src/services/auth-service'
import { IUserStore } from '../../src/services/user-store'
import { loadSharedValidator } from '../../src/services/validate-interceptor'
import {
	type Answer,
	noAnswer,
	ok,
	stubRpcServer,
	unavailable,
} from '../helpers/fake-rpc-server'
import { createMockAppConfig } from '../helpers/mock-app-config'
import { createMockAuth } from '../helpers/mock-auth'

const SPEC = 'components/infrastructure/fan/web/global/app-shell'
const ORDER_ID = '0190a000-0000-7000-8000-000000000001'
/** The default time limit of a call (`/config.json` `rpcTimeoutMs`). */
const TIME_LIMIT = 10_000

describe('OrderRoute on a server that gives no good answer (fixture)', () => {
	beforeAll(async () => {
		// Imported on first use; fake timers must not wait for them.
		await Promise.all([
			loadSharedValidator(),
			import('../../src/adapter/rpc/client/order-client'),
		])
	})

	beforeEach(() => {
		vi.useFakeTimers()
	})

	afterEach(() => {
		setRpcTelemetrySink(null)
		vi.useRealTimers()
		vi.unstubAllGlobals()
	})

	async function open(read: Answer) {
		const server = stubRpcServer({ 'OrderService/Get': [read] })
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
				Registration.instance(IAppConfig, createMockAppConfig()),
				Registration.instance(IAuthService, createMockAuth()),
				Registration.instance(ITicketRpcClient, { list: async () => [] }),
				Registration.instance(IConcertRpcClient, { get: vi.fn() }),
				Registration.instance(IUserStore, { currentLanguage: 'en' }),
				OrderRoute,
			)
			.build().started
		const vm = CustomElement.for<OrderRoute>(
			fixture.appHost.querySelector('order-route') as HTMLElement,
		).viewModel
		vm.loading({ orderId: ORDER_ID })
		/** Lets `ms` pass and what was answered reach the screen. */
		const after = async (ms: number) => {
			await vi.advanceTimersByTimeAsync(ms)
			await tasksSettled()
		}
		return {
			fixture,
			vm,
			after,
			reads: () => server.to('OrderService/Get'),
			text: () => fixture.appHost.textContent ?? '',
		}
	}

	// @spec components/infrastructure/fan/web/global/app-shell "The server stays unavailable"
	it(`@spec ${SPEC} "The server stays unavailable"`, async () => {
		const page = await open(unavailable)

		await page.after(TIME_LIMIT)

		expect(page.reads()).toHaveLength(2)
		expect(page.text()).toContain(en.failure.service.title)
		await page.fixture.stop(true)
	})

	// @spec components/infrastructure/fan/web/global/app-shell "Backend does not answer"
	it(`@spec ${SPEC} "Backend does not answer"`, async () => {
		const ended = vi.fn()
		setRpcTelemetrySink(ended)
		const page = await open(noAnswer)

		await page.after(TIME_LIMIT - 1)
		expect(page.vm.step).toBe('loading')

		await page.after(1)
		expect(ended).toHaveBeenCalledExactlyOnceWith(
			'liverty_music.rpc.order.v1.OrderService/Get',
			expect.any(Number),
			'deadline_exceeded',
		)
		expect(page.text()).toContain(en.failure.noAnswer.title)
		expect(page.reads()).toHaveLength(1)
		await page.fixture.stop(true)
	})

	// @spec components/infrastructure/fan/web/global/app-shell "Backend answers in time"
	it(`@spec ${SPEC} "Backend answers in time"`, async () => {
		const order = ok({
			order: {
				id: { value: ORDER_ID },
				status: 'ORDER_STATUS_PAID',
				amount: '10000',
				currency: 'JPY',
			},
		})
		const page = await open(
			() =>
				new Promise<Response>((resolve) => {
					setTimeout(() => resolve(order()), TIME_LIMIT - 1)
				}),
		)

		await page.after(TIME_LIMIT)

		expect(page.text()).toContain('¥10,000')
		expect(page.fixture.appHost.querySelector('page-error')).toBeNull()
		await page.fixture.stop(true)
	})
})

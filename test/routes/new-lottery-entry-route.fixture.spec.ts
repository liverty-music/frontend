import { I18nConfiguration } from '@aurelia/i18n'
import { IRouter } from '@aurelia/router'
import { tasksSettled } from '@aurelia/runtime'
import { createFixture } from '@aurelia/testing'
import { EventSchema } from '@buf/liverty-music_schema.bufbuild_es/liverty_music/entity/v1/event_pb.js'
import { SeriesSchema } from '@buf/liverty-music_schema.bufbuild_es/liverty_music/entity/v1/series_pb.js'
import { create } from '@bufbuild/protobuf'
import { Code, ConnectError } from '@connectrpc/connect'
import { CustomElement, Registration } from 'aurelia'
import { describe, expect, it, vi } from 'vitest'

import { IConcertRpcClient } from '../../src/adapter/rpc/client/concert-client'
import { ILotteryEntryRpcClient } from '../../src/adapter/rpc/client/lottery-entry-client'
import { ITicketSaleRpcClient } from '../../src/adapter/rpc/client/ticket-sale-client'
import type {
	EventTicketSales,
	TicketSale,
} from '../../src/entities/ticket-sale'
import { IAnalyticsService } from '../../src/lib/analytics/analytics-service'
import en from '../../src/locales/en/translation.json'
import ja from '../../src/locales/ja/translation.json'
import { NewLotteryEntryRoute } from '../../src/routes/new-lottery-entry/new-lottery-entry-route'
import { IErrorBoundaryService } from '../../src/services/error-boundary-service'
import { IHeldSeatTypeService } from '../../src/services/held-seat-type-service'
import { IIdentityVerificationService } from '../../src/services/identity-verification-service'
import { IStripeService } from '../../src/services/stripe-service'
import { IUserStore } from '../../src/services/user-store'
import { createMockAnalytics } from '../helpers/mock-analytics'
import { createMockErrorBoundary } from '../helpers/mock-error-boundary'
import { routeNodeWithQuery } from '../helpers/route-node'

const EVENT_ID = 'event-1'
const SALE_ID = 'sale-1'
const STOCK_ID = 'stock-s'

/** The ファンクラブ先行 lottery of the 3 November event, 8000 yen, limit 4. */
const presale: TicketSale = {
	id: 'sale-1',
	name: 'ファンクラブ先行',
	method: 'lottery',
	saleStartTime: new Date(Date.now() - 60 * 60 * 1000),
	saleEndTime: new Date(Date.now() + 9 * 24 * 60 * 60 * 1000),
	verificationRequirement: 'none',
	eventIds: [EVENT_ID],
}

/** The presale with the event's S席 stock, 8000 yen, and a limit of 4. */
const tickets: EventTicketSales = {
	sales: [presale],
	stocks: [
		{
			id: STOCK_ID,
			eventId: EVENT_ID,
			seatTypeId: 'seat-s',
			seatTypeName: 'S席',
			price: 8000,
			state: 'available',
			lowStock: false,
			resaleOpen: false,
		},
	],
	perAccountLimit: 4,
}

const concert = {
	event: create(EventSchema, {
		id: { value: EVENT_ID },
		localDate: { value: { year: 2026, month: 11, day: 3 } },
		listedVenueName: { value: 'Zepp Haneda' },
		seriesId: { value: 's1' },
	}),
	series: create(SeriesSchema, {
		id: { value: 's1' },
		title: { value: 'ONE MAN LIVE' },
	}),
	artists: [],
}

/**
 * Renders the real lottery entry template with the real translation bundles
 * and the route loaded for the presale and its S席 stock.
 */
async function render(
	lng: 'ja' | 'en',
	user?: Record<string, unknown>,
	options: {
		/** What reading the User again answers; the User at hand by default. */
		userReadAgain?: Record<string, unknown>
		/** AuthorizeCard's answer. */
		authorizeCard?: ReturnType<typeof vi.fn>
	} = {},
) {
	const authorizeCard = options.authorizeCard ?? vi.fn()
	const router = { load: vi.fn() }
	const fixture = await createFixture(
		'<new-lottery-entry-route></new-lottery-entry-route>',
		class App {},
		[
			// Key actions add a step for the error report.
			Registration.instance(IErrorBoundaryService, createMockErrorBoundary()),
			Registration.instance(IAnalyticsService, createMockAnalytics()),
			I18nConfiguration.customize((options) => {
				options.initOptions = {
					lng,
					resources: { ja: { translation: ja }, en: { translation: en } },
					fallbackLng: 'ja',
				}
			}),
			Registration.instance(IConcertRpcClient, {
				get: vi.fn().mockResolvedValue(concert),
			}),
			Registration.instance(ITicketSaleRpcClient, {
				listByEvent: vi.fn().mockResolvedValue(tickets),
			}),
			Registration.instance(IHeldSeatTypeService, {
				heldTickets: vi.fn().mockResolvedValue(null),
			}),
			Registration.instance(ILotteryEntryRpcClient, { authorizeCard }),
			Registration.instance(IStripeService, { isConfigured: true }),
			Registration.instance(IIdentityVerificationService, {}),
			Registration.instance(IUserStore, {
				current: user,
				currentLanguage: lng,
				refresh: vi.fn(async () => options.userReadAgain ?? user),
			}),
			Registration.instance(IRouter, router),
			NewLotteryEntryRoute,
		],
	).started
	const host = fixture.appHost.querySelector(
		'new-lottery-entry-route',
	) as Element
	const vm = CustomElement.for<NewLotteryEntryRoute>(host).viewModel
	vm.loading(
		{ id: EVENT_ID },
		routeNodeWithQuery({ sale: SALE_ID, stock: STOCK_ID }),
	)
	await vi.waitFor(() => expect(vm.step).toBe('count'))
	await tasksSettled()
	return { fixture, vm, authorizeCard, router }
}

const byTestId = (host: HTMLElement, id: string) =>
	host.querySelector(`[data-testid="${id}"]`)
const phoneError = (host: HTMLElement) =>
	host.querySelector('#lottery-entry-phone-error')
const phoneInput = (host: HTMLElement) =>
	host.querySelector('input[type="tel"]') as HTMLInputElement

describe('NewLotteryEntryRoute unverified email (fixture)', () => {
	const SPEC = 'components/infrastructure/fan/web/route/new-lottery-entry'

	/** Fill in the 本人確認 step and continue from it. */
	async function continueWithDetails(vm: NewLotteryEntryRoute) {
		vm.toPersonalDetails()
		vm.fullName = '山田 花子'
		vm.phoneNumber = '090-1234-5678'
		await vm.toPayment()
		await tasksSettled()
	}

	it(`@spec ${SPEC} "Not verified"`, async () => {
		const { fixture, vm, authorizeCard, router } = await render('ja', {
			id: 'u1',
			emailVerified: false,
		})

		await continueWithDetails(vm)

		expect(authorizeCard).not.toHaveBeenCalled()
		expect(byTestId(fixture.appHost, 'lottery-entry-payment')).toBeNull()
		expect(
			byTestId(fixture.appHost, 'lottery-entry-email-unverified')?.textContent,
		).toContain(ja.emailVerification.required.body)
		;(
			byTestId(fixture.appHost, 'email-unverified-settings') as HTMLElement
		).click()
		expect(router.load).toHaveBeenCalledExactlyOnceWith('/settings')
		await fixture.stop(true)
	})

	it(`@spec ${SPEC} "Refused by the server"`, async () => {
		const { fixture, vm } = await render(
			'ja',
			{ id: 'u1', emailVerified: true },
			{
				userReadAgain: { id: 'u1', emailVerified: false },
				authorizeCard: vi
					.fn()
					.mockRejectedValue(
						new ConnectError('refused', Code.FailedPrecondition),
					),
			},
		)

		await continueWithDetails(vm)

		expect(vm.step).toBe('email-unverified')
		expect(vm.message).toBeNull()
		expect(
			byTestId(fixture.appHost, 'lottery-entry-email-unverified')?.textContent,
		).toContain(ja.emailVerification.required.body)
		await fixture.stop(true)
	})
})

describe('NewLotteryEntryRoute seat type (fixture)', () => {
	it('shows the sale name, the event, the seat type, the price and offers 1 to 4 tickets', async () => {
		// @spec components/infrastructure/fan/web/route/new-lottery-entry "Presale entry"
		const { fixture } = await render('ja')
		const host = fixture.appHost

		expect(byTestId(host, 'lottery-entry-sale-name')?.textContent).toBe(
			'ファンクラブ先行',
		)
		expect(byTestId(host, 'lottery-entry-event')?.textContent).toContain(
			'2026年11月3日',
		)
		expect(byTestId(host, 'lottery-entry-seat-type')?.textContent).toBe('S席')
		expect(byTestId(host, 'lottery-entry-price')?.textContent).toBe(
			'1枚 8,000円（税込）',
		)
		const options = [
			...host.querySelectorAll<HTMLOptionElement>(
				'[data-testid="lottery-entry-count-select"] option',
			),
		].map((o) => o.textContent)
		expect(options).toEqual(['1', '2', '3', '4'])
		await fixture.stop(true)
	})
})

describe('NewLotteryEntryRoute saved details (fixture)', () => {
	it("shows the fan's saved name and phone number in the fields", async () => {
		// @spec components/infrastructure/fan/web/route/new-lottery-entry "Returning fan"
		const { fixture, vm } = await render('ja', {
			id: 'u1',
			fullName: '山田 花子',
			phoneNumber: '+819012345678',
		})
		vm.step = 'personal-details'
		await tasksSettled()
		const host = fixture.appHost

		const name = byTestId(host, 'lottery-entry-name') as HTMLInputElement
		expect(name.value).toBe('山田 花子')
		expect(phoneInput(host).value).toBe('090-1234-5678')
		expect(host.textContent).toContain(ja.newLotteryEntry.personalDetails.note)
		await fixture.stop(true)
	})

	it('leaves both fields empty for a first entry', async () => {
		// @spec components/infrastructure/fan/web/route/new-lottery-entry "First entry"
		const { fixture, vm } = await render('ja', { id: 'u1' })
		vm.step = 'personal-details'
		await tasksSettled()
		const host = fixture.appHost

		const name = byTestId(host, 'lottery-entry-name') as HTMLInputElement
		expect(name.value).toBe('')
		expect(phoneInput(host).value).toBe('')
		await fixture.stop(true)
	})
})

describe('NewLotteryEntryRoute phone field (fixture)', () => {
	// @spec components/infrastructure/fan/web/route/new-lottery-entry "Number fits neither form"
	it.each([
		['ja', ja.newLotteryEntry.phoneInvalid],
		['en', en.newLotteryEntry.phoneInvalid],
	] as const)(
		'shows the %s invalid-number message and disables continue',
		async (lng, message) => {
			const { fixture, vm } = await render(lng)
			vm.step = 'personal-details'
			vm.fullName = '山田太郎'
			vm.phoneNumber = '12345'
			await tasksSettled()

			const host = fixture.appHost
			expect(phoneError(host)?.textContent).toBe(message)
			expect(phoneInput(host).getAttribute('aria-invalid')).toBe('true')
			expect(phoneInput(host).getAttribute('aria-describedby')).toBe(
				'lottery-entry-phone-error',
			)
			const proceed = byTestId(
				host,
				'lottery-entry-to-payment',
			) as HTMLButtonElement
			expect(proceed.disabled).toBe(true)
			await fixture.stop(true)
		},
	)

	it('hides the message for an empty or convertible number', async () => {
		const { fixture, vm } = await render('ja')
		vm.step = 'personal-details'
		await tasksSettled()
		const host = fixture.appHost
		expect(phoneError(host)).toBeNull()

		vm.phoneNumber = '090-1234-5678'
		await tasksSettled()

		expect(phoneError(host)).toBeNull()
		expect(phoneInput(host).getAttribute('aria-invalid')).toBe('false')
		await fixture.stop(true)
	})
})

import { EventSchema } from '@buf/liverty-music_schema.bufbuild_es/liverty_music/entity/v1/event_pb.js'
import {
	PublishState,
	SeriesSchema,
} from '@buf/liverty-music_schema.bufbuild_es/liverty_music/entity/v1/series_pb.js'
import { create } from '@bufbuild/protobuf'
import { Code, ConnectError } from '@connectrpc/connect'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { ResolvedConcert } from '../../adapter/rpc/client/concert-client'
import type { LotteryEntry } from '../../entities/lottery-entry'
import type {
	EventTicketSales,
	TicketSale,
	TicketStock,
} from '../../entities/ticket-sale'
import type { ConfirmCardAuthorizationResult } from '../../services/stripe-service'

// ── Mocks ──────────────────────────────────────────────────────────────────

const mockLogger = {
	scopeTo: () => ({
		info: vi.fn(),
		warn: vi.fn(),
		error: vi.fn(),
		debug: vi.fn(),
	}),
}

const EVENT_ID = '019a0000-0000-7000-8000-0000000000e1'
const SALE_ID = '019a0000-0000-7000-8000-0000000000c1'
const STOCK_ID = '019a0000-0000-7000-8000-0000000000d1'
const A_STOCK_ID = '019a0000-0000-7000-8000-0000000000d2'

/** An instant at the given Japan-time hour on a 2026-11 day. */
function jst(day: number, hour: number): Date {
	return new Date(Date.UTC(2026, 10, day, hour - 9))
}

const concert: ResolvedConcert = {
	event: create(EventSchema, {
		id: { value: EVENT_ID },
		localDate: { value: { year: 2026, month: 11, day: 3 } },
		startTime: { value: tokyoTimeOfDay(jst(3, 19)) },
		venue: { timeZone: { value: 'Asia/Tokyo' } },
		listedVenueName: { value: 'Zepp Haneda' },
		seriesId: { value: 's1' },
	}),
	series: create(SeriesSchema, {
		id: { value: 's1' },
		title: { value: 'ONE MAN LIVE' },
		publishState: PublishState.PUBLISHED,
	}),
	artists: [],
}

/** The ファンクラブ先行 lottery, open now, 8000 yen with a limit of 4. */
function presale(o: Partial<TicketSale> = {}): TicketSale {
	return {
		id: SALE_ID,
		name: 'ファンクラブ先行',
		method: 'lottery',
		saleStartTime: new Date(Date.now() - 24 * 60 * 60 * 1000),
		saleEndTime: new Date(Date.now() + 9 * 24 * 60 * 60 * 1000),
		verificationRequirement: 'none',
		eventIds: [EVENT_ID],
		...o,
	}
}

/** The 3 November event's S席 stock, 8000 yen. */
const S_SEAT: TicketStock = {
	id: STOCK_ID,
	eventId: EVENT_ID,
	seatTypeId: 'seat-s',
	seatTypeName: 'S席',
	price: 8000,
	state: 'available',
	lowStock: false,
	resaleOpen: false,
}

/** Its A席 stock, 6000 yen. */
const A_SEAT: TicketStock = {
	...S_SEAT,
	id: A_STOCK_ID,
	seatTypeId: 'seat-a',
	seatTypeName: 'A席',
	price: 6000,
}

/** ListByEvent's answer: `sale` with the S席 and A席 stocks, limit 4. */
function tickets(sale: TicketSale = presale()): EventTicketSales {
	return { sales: [sale], stocks: [S_SEAT, A_SEAT], perAccountLimit: 4 }
}

function entered(o: Partial<LotteryEntry> = {}): LotteryEntry {
	return {
		id: 'entry-1',
		orderId: 'order-1',
		ticketSaleId: SALE_ID,
		ticketStockId: STOCK_ID,
		ticketCount: 2,
		state: 'entered',
		...o,
	}
}

const CARD_AUTHORIZATION = {
	id: 'pi_lottery_1',
	secret: 'card_authorization_secret_123',
}

const mockConcert = { get: vi.fn() }
const mockSale = { listByEvent: vi.fn() }
const mockEntry = {
	authorizeCard: vi.fn(),
	confirm: vi.fn(),
	listByTicketSale: vi.fn(),
}
const mockHeldSeatTypes = { heldTickets: vi.fn() }

// A minimal fake Elements group + Payment Element. The service's
// createElements/confirmCardAuthorization are mocked, so these only need to
// satisfy the mount handshake in the viewmodel.
const fakePaymentElement = { mount: vi.fn(), destroy: vi.fn() }
const fakeElements = { create: vi.fn(() => fakePaymentElement) }
const fakeStripe = {}

const mockStripe = {
	isConfigured: true,
	createElements: vi.fn(),
	confirmCardAuthorization: vi.fn(),
}

const mockIdentityVerifications = { get: vi.fn() }
const mockRouter = { load: vi.fn(async () => true) }
const mockUserStore: { current: unknown; currentLanguage: string } = {
	current: undefined,
	currentLanguage: 'ja',
}

const mockAnalytics = { capture: vi.fn() }

vi.mock('aurelia', async (importOriginal) => {
	const actual = await importOriginal<typeof import('aurelia')>()
	return {
		...actual,
		resolve: vi.fn((token: unknown) => {
			const map: Record<string, unknown> = {
				ILogger: mockLogger,
				// Key actions add a step for the error report.
				IErrorBoundaryService: { addBreadcrumb: () => {} },
				IAnalyticsService: mockAnalytics,
				IConcertRpcClient: mockConcert,
				ITicketSaleRpcClient: mockSale,
				ILotteryEntryRpcClient: mockEntry,
				IStripeService: mockStripe,
				IIdentityVerificationService: mockIdentityVerifications,
				IUserStore: mockUserStore,
				IRouter: mockRouter,
				IHeldSeatTypeService: mockHeldSeatTypes,
			}
			return map[(token as { friendlyName?: string }).friendlyName ?? ''] ?? {}
		}),
	}
})

import { routeNodeWithQuery } from '../../../test/helpers/route-node'
import { tokyoTimeOfDay } from '../../../test/helpers/tokyo-time'
import { Events } from '../../lib/analytics/analytics-service'
import { NewLotteryEntryRoute } from './new-lottery-entry-route'

// Flush pending microtasks (the mount handshake uses queueMicrotask).
const flush = () => new Promise((r) => setTimeout(r, 0))

async function open(): Promise<NewLotteryEntryRoute> {
	const sut = new NewLotteryEntryRoute()
	sut.loading(
		{ id: EVENT_ID },
		routeNodeWithQuery({ sale: SALE_ID, stock: STOCK_ID }),
	)
	await vi.waitFor(() => expect(sut.step).not.toBe('loading'))
	return sut
}

/** Open the entry, choose 2 tickets and fill in the personal details. */
async function toPersonalDetails(
	phone = '090-1234-5678',
): Promise<NewLotteryEntryRoute> {
	const sut = await open()
	sut.ticketCount = 2
	sut.toPersonalDetails()
	sut.fullName = '山田 花子'
	sut.phoneNumber = phone
	return sut
}

/** Reach the card form with a card authorization for 2 tickets. */
async function toPayment(phone?: string): Promise<NewLotteryEntryRoute> {
	const sut = await toPersonalDetails(phone)
	sut.paymentElementHost = document.createElement('div')
	await sut.toPayment()
	await flush()
	return sut
}

describe('NewLotteryEntryRoute', () => {
	beforeEach(() => {
		vi.clearAllMocks()
		mockStripe.isConfigured = true
		mockUserStore.current = undefined
		mockConcert.get.mockResolvedValue(concert)
		mockSale.listByEvent.mockResolvedValue(tickets())
		mockHeldSeatTypes.heldTickets.mockResolvedValue(null)
		mockEntry.authorizeCard.mockResolvedValue(CARD_AUTHORIZATION)
		mockEntry.confirm.mockResolvedValue(entered())
		mockEntry.listByTicketSale.mockResolvedValue([])
		mockStripe.createElements.mockResolvedValue({
			stripe: fakeStripe,
			elements: fakeElements,
		})
		mockStripe.confirmCardAuthorization.mockResolvedValue({
			cardAuthorizationId: 'pi_confirmed_999',
		} satisfies ConfirmCardAuthorizationResult)
		mockIdentityVerifications.get.mockResolvedValue(undefined)
	})

	describe('the seat type entered', () => {
		it('shows the sale name, the event, the seat type, the price and offers 1 to the limit', async () => {
			// @spec components/infrastructure/fan/web/route/new-lottery-entry "Presale entry"
			const sut = await open()

			expect(sut.step).toBe('count')
			expect(sut.sale?.name).toBe('ファンクラブ先行')
			expect(sut.event?.title).toBe('ONE MAN LIVE')
			expect(sut.dateLabel).toBe('2026年11月3日(火)')
			expect(sut.seatTypeName).toBe('S席')
			expect(sut.yen(sut.price)).toBe('8,000')
			expect(sut.perAccountLimit).toBe(4)
			expect(sut.countOptions).toEqual([1, 2, 3, 4])
		})

		it('shows not found for a sale that is not a lottery', async () => {
			mockSale.listByEvent.mockResolvedValue(
				tickets(presale({ method: 'firstCome' })),
			)
			const sut = await open()
			expect(sut.step).toBe('not-found')
		})

		it('says the lottery takes no entries outside its window', async () => {
			mockSale.listByEvent.mockResolvedValue(
				tickets(presale({ saleEndTime: new Date(Date.now() - 1000) })),
			)
			const sut = await open()
			expect(sut.step).toBe('closed')
		})

		it('fails closed when payments are not configured', async () => {
			mockStripe.isConfigured = false
			const sut = await open()
			expect(sut.step).toBe('unavailable')
		})
	})

	describe('saved details are prefilled', () => {
		it("fills in the fan's saved name and phone number", async () => {
			// @spec components/infrastructure/fan/web/route/new-lottery-entry "Returning fan"
			mockUserStore.current = {
				id: 'u1',
				fullName: '山田 花子',
				phoneNumber: '+819012345678',
			}
			const sut = await open()

			expect(sut.fullName).toBe('山田 花子')
			expect(sut.phoneNumber).toBe('090-1234-5678')
		})

		it('leaves both fields empty for a fan who never gave them', async () => {
			// @spec components/infrastructure/fan/web/route/new-lottery-entry "First entry"
			mockUserStore.current = { id: 'u1' }
			const sut = await open()

			expect(sut.fullName).toBe('')
			expect(sut.phoneNumber).toBe('')
		})
	})

	describe('AuthorizeCard → Confirm', () => {
		it('reports the entry started and submitted with the count', async () => {
			// @spec components/infrastructure/fan/web/route/new-lottery-entry "Entry submitted"
			const sut = await toPayment()

			await sut.confirmEntry()

			const choice = {
				event_id: EVENT_ID,
				ticket_stock_id: STOCK_ID,
				ticket_count: 2,
			}
			expect(mockAnalytics.capture.mock.calls).toEqual([
				[Events.TicketLotteryEntryStarted, choice],
				[Events.TicketLotteryEntrySubmitted, choice],
			])
			expect(sut.step).toBe('done')
		})

		// @spec components/infrastructure/fan/web/route/new-lottery-entry "After confirming"
		it("leads to the sale's entries under the concert once confirmed", async () => {
			const sut = await toPayment()

			await sut.confirmEntry()

			expect(sut.step).toBe('done')
			expect(sut.entryStatusUrl).toBe(
				`/concerts/${EVENT_ID}/lottery-entries?sale=${SALE_ID}`,
			)
		})

		it('reports the entry started on the first AuthorizeCard only', async () => {
			const sut = await toPayment()
			sut.backToPersonalDetails()
			await sut.toPayment()

			expect(mockEntry.authorizeCard).toHaveBeenCalledTimes(2)
			expect(mockAnalytics.capture.mock.calls.map(([name]) => name)).toEqual([
				Events.TicketLotteryEntryStarted,
			])
		})

		it('reports no submission when Confirm fails', async () => {
			mockEntry.confirm.mockRejectedValue(new Error('unavailable'))
			const sut = await toPayment()

			await sut.confirmEntry()

			expect(mockAnalytics.capture.mock.calls.map(([name]) => name)).toEqual([
				Events.TicketLotteryEntryStarted,
			])
		})

		it('calls nothing until the fan authorizes their card', async () => {
			const sut = await toPersonalDetails()

			expect(mockEntry.authorizeCard).not.toHaveBeenCalled()
			expect(mockAnalytics.capture).not.toHaveBeenCalled()
			expect(sut.step).toBe('personal-details')
		})

		it('authorizes the count with the name and E.164 phone number and mounts the card form', async () => {
			const sut = await toPayment()

			expect(mockEntry.authorizeCard).toHaveBeenCalledWith(
				SALE_ID,
				STOCK_ID,
				2,
				'山田 花子',
				'+819012345678',
				undefined,
				expect.anything(),
			)
			expect(mockStripe.createElements).toHaveBeenCalledWith(
				'card_authorization_secret_123',
			)
			expect(fakePaymentElement.mount).toHaveBeenCalledOnce()
			expect(sut.step).toBe('payment')
		})

		it('saves the authorized name and phone number on the User', async () => {
			mockUserStore.current = { id: 'u1' }
			await toPayment()

			expect(mockUserStore.current).toEqual({
				id: 'u1',
				fullName: '山田 花子',
				phoneNumber: '+819012345678',
			})
		})

		it('shows the entry as made only after Confirm succeeds', async () => {
			let resolveConfirm: (e: LotteryEntry) => void = () => {}
			mockEntry.confirm.mockReturnValue(
				new Promise<LotteryEntry>((r) => {
					resolveConfirm = r
				}),
			)
			const sut = await toPayment()

			const done = sut.confirmEntry()
			await flush()
			expect(mockStripe.confirmCardAuthorization).toHaveBeenCalledOnce()
			expect(mockEntry.confirm).toHaveBeenCalledWith(
				'pi_lottery_1',
				expect.anything(),
			)
			expect(sut.step).toBe('submitting')
			expect(sut.entry).toBeNull()

			resolveConfirm(entered())
			await done
			expect(sut.step).toBe('done')
			expect(sut.entry?.state).toBe('entered')
		})

		it.each([
			// @spec components/infrastructure/fan/web/route/new-lottery-entry "Domestic number with hyphens"
			['090-1234-5678', '+819012345678'],
			// @spec components/infrastructure/fan/web/route/new-lottery-entry "Landline number"
			['03 1234 5678', '+81312345678'],
			// @spec components/infrastructure/fan/web/route/new-lottery-entry "E.164 number with spaces"
			['+81 90 1234 5678', '+819012345678'],
		])('enters %j with the phone number %j', async (typed, sent) => {
			const sut = await toPayment(typed)

			await sut.confirmEntry()

			expect(mockEntry.authorizeCard).toHaveBeenCalledWith(
				SALE_ID,
				STOCK_ID,
				2,
				'山田 花子',
				sent,
				undefined,
				expect.anything(),
			)
			// The field keeps what the fan typed.
			expect(sut.phoneNumber).toBe(typed)
			expect(sut.step).toBe('done')
		})

		it('authorizes the card again when the count changes after authorizing', async () => {
			// @spec components/infrastructure/fan/web/route/new-lottery-entry "Count changed after authorizing"
			const sut = await toPayment()
			sut.backToPersonalDetails()
			sut.backToCount()
			sut.ticketCount = 3
			sut.toPersonalDetails()
			mockEntry.authorizeCard.mockResolvedValueOnce({
				id: 'pi_lottery_2',
				secret: 'card_authorization_secret_456',
			})
			mockEntry.confirm.mockResolvedValueOnce(entered({ ticketCount: 3 }))

			await sut.toPayment()
			await flush()
			await sut.confirmEntry()

			expect(mockEntry.authorizeCard.mock.calls.map((c) => c[2])).toEqual([
				2, 3,
			])
			expect(mockStripe.createElements).toHaveBeenLastCalledWith(
				'card_authorization_secret_456',
			)
			expect(mockEntry.confirm).toHaveBeenCalledOnce()
			expect(mockEntry.confirm).toHaveBeenCalledWith(
				'pi_lottery_2',
				expect.anything(),
			)
			expect(sut.step).toBe('done')
			expect(sut.entry?.ticketCount).toBe(3)
		})

		it('keeps the count once the card is authenticated', async () => {
			mockEntry.confirm.mockRejectedValueOnce(new Error('unavailable'))
			const sut = await toPayment()
			await sut.confirmEntry()
			expect(sut.cardConfirmed).toBe(true)

			sut.backToPersonalDetails()

			expect(sut.step).toBe('payment')
		})
	})

	describe('phone number entry', () => {
		// @spec components/infrastructure/fan/web/route/new-lottery-entry "Number fits neither form"
		it.each(['12345', '9012345678'])(
			'keeps continue disabled and flags %j as invalid',
			async (phone) => {
				const sut = await toPersonalDetails(phone)

				expect(sut.isPersonalDetailsValid).toBe(false)
				expect(sut.isPhoneInvalid).toBe(true)
				await sut.toPayment()
				expect(mockEntry.authorizeCard).not.toHaveBeenCalled()
				expect(sut.step).toBe('personal-details')
			},
		)

		it('does not flag an empty phone number as invalid', async () => {
			const sut = await toPersonalDetails('  ')
			expect(sut.isPhoneInvalid).toBe(false)
			expect(sut.isPersonalDetailsValid).toBe(false)
		})
	})

	describe('errors', () => {
		it('says the entry cannot be made now when AuthorizeCard is refused for a cause no count fixes', async () => {
			// @spec components/infrastructure/fan/web/route/new-lottery-entry "Refused for another reason"
			mockEntry.authorizeCard.mockRejectedValue(
				new ConnectError('event is not published', Code.FailedPrecondition),
			)
			const sut = await toPersonalDetails()

			await sut.toPayment()

			expect(sut.step).toBe('refused')
			expect(sut.message).toEqual({
				key: 'newLotteryEntry.refused.unavailable',
			})
		})

		it('returns to the 本人確認 step when AuthorizeCard refuses the name or phone number', async () => {
			// @spec components/infrastructure/fan/web/route/new-lottery-entry "Name or phone number refused"
			mockEntry.authorizeCard.mockRejectedValue(
				new ConnectError(
					'full name must be 1 to 200 characters',
					Code.InvalidArgument,
				),
			)
			const sut = await toPersonalDetails()

			await sut.toPayment()

			expect(sut.step).toBe('personal-details')
			expect(sut.message).toEqual({
				key: 'newLotteryEntry.personalDetails.refused',
			})
			expect(sut.fullName).toBe('山田 花子')
			expect(sut.phoneNumber).toBe('090-1234-5678')
			expect(sut.ticketCount).toBe(2)
		})

		it('says the per-account limit when the held tickets and the count exceed it', async () => {
			// @spec components/infrastructure/fan/web/route/new-lottery-entry "Over the limit with held tickets"
			mockEntry.authorizeCard.mockRejectedValue(
				new ConnectError('does not fit', Code.FailedPrecondition),
			)
			mockHeldSeatTypes.heldTickets.mockResolvedValue({
				stock: S_SEAT,
				count: 3,
			})
			const sut = await toPersonalDetails()

			await sut.toPayment()

			expect(mockEntry.authorizeCard).toHaveBeenCalledWith(
				SALE_ID,
				STOCK_ID,
				2,
				'山田 花子',
				'+819012345678',
				undefined,
				expect.anything(),
			)
			expect(sut.step).toBe('count')
			expect(sut.message).toEqual({
				key: 'newLotteryEntry.count.limit',
				params: { limit: 4 },
			})
		})

		it('sends no count above the per-account limit', async () => {
			// @spec components/infrastructure/fan/web/route/new-lottery-entry "Count above the limit is not sent"
			const sut = await toPersonalDetails()
			sut.ticketCount = 5

			await sut.toPayment()

			expect(mockEntry.authorizeCard).not.toHaveBeenCalled()
			expect(sut.step).toBe('count')
			expect(sut.message).toEqual({
				key: 'newLotteryEntry.count.limit',
				params: { limit: 4 },
			})
		})

		it('says the fan holds another seat type when AuthorizeCard is refused for that', async () => {
			mockEntry.authorizeCard.mockRejectedValue(
				new ConnectError('seat type', Code.FailedPrecondition),
			)
			mockHeldSeatTypes.heldTickets.mockResolvedValue({
				stock: A_SEAT,
				count: 2,
			})
			const sut = await toPersonalDetails()

			await sut.toPayment()

			expect(sut.step).toBe('refused')
			expect(sut.message).toEqual({
				key: 'newLotteryEntry.refused.otherSeatType',
				params: { seatType: 'A席' },
			})
		})

		it('says the fan has entered already when AuthorizeCard is refused for that', async () => {
			mockEntry.authorizeCard.mockRejectedValue(
				new ConnectError('entered', Code.FailedPrecondition),
			)
			mockEntry.listByTicketSale.mockResolvedValue([entered()])
			const sut = await toPersonalDetails()

			await sut.toPayment()

			expect(sut.step).toBe('refused')
			expect(sut.message).toEqual({
				key: 'newLotteryEntry.refused.alreadyEntered',
			})
			expect(sut.alreadyEntered).toBe(true)
		})

		it('surfaces a card error and does not Confirm', async () => {
			mockStripe.confirmCardAuthorization.mockResolvedValueOnce({
				errorKey: 'payment.error.declined',
			})
			const sut = await toPayment()

			await sut.confirmEntry()

			expect(mockEntry.confirm).not.toHaveBeenCalled()
			expect(sut.cardError).toBe('payment.error.declined')
			expect(sut.step).toBe('payment')
		})

		it('retries Confirm without confirming the card again', async () => {
			mockEntry.confirm.mockRejectedValueOnce(new Error('server rejected'))
			const sut = await toPayment()

			await sut.confirmEntry()
			expect(sut.message?.key).toBe('newLotteryEntry.error.confirm')
			expect(sut.step).toBe('payment')

			await sut.confirmEntry()
			expect(mockStripe.confirmCardAuthorization).toHaveBeenCalledOnce()
			expect(mockEntry.confirm).toHaveBeenCalledTimes(2)
			expect(mockEntry.confirm).toHaveBeenLastCalledWith(
				'pi_lottery_1',
				expect.anything(),
			)
			expect(sut.step).toBe('done')
		})
	})

	describe('a refused entry is explained', () => {
		it('says the window has closed and nothing will be charged', async () => {
			// @spec components/infrastructure/fan/web/route/new-lottery-entry "Window closed while confirming"
			const sut = await toPayment()
			mockEntry.confirm.mockRejectedValue(
				new ConnectError('closed', Code.FailedPrecondition),
			)
			// The end time passes while the fan authenticates the card.
			if (sut.sale) {
				sut.sale = { ...sut.sale, saleEndTime: new Date(Date.now() - 1000) }
			}

			await sut.confirmEntry()

			expect(sut.step).toBe('refused')
			expect(sut.message).toEqual({ key: 'newLotteryEntry.refused.closed' })
			expect(sut.entry).toBeNull()
			expect(mockAnalytics.capture.mock.calls.map(([name]) => name)).toEqual([
				Events.TicketLotteryEntryStarted,
			])
		})

		it('says the fan already has an entry in this sale for this event', async () => {
			// @spec components/infrastructure/fan/web/route/new-lottery-entry "Already entered the sale"
			const sut = await toPayment()
			mockEntry.confirm.mockRejectedValue(
				new ConnectError('second entry', Code.FailedPrecondition),
			)
			// The earlier entry is for A席; this one chose S席.
			mockEntry.listByTicketSale.mockResolvedValue([
				entered({ id: 'entry-0', ticketStockId: A_STOCK_ID }),
			])

			await sut.confirmEntry()

			expect(mockEntry.listByTicketSale).toHaveBeenCalledWith(
				SALE_ID,
				expect.anything(),
			)
			expect(sut.step).toBe('refused')
			expect(sut.message).toEqual({
				key: 'newLotteryEntry.refused.alreadyEntered',
			})
			expect(sut.alreadyEntered).toBe(true)
			expect(sut.canTryAgain).toBe(false)
		})

		it.each([Code.FailedPrecondition, Code.InvalidArgument])(
			'says the entry was not made for another refusal (%s) and lets the fan try again',
			async (code) => {
				const sut = await toPayment()
				mockEntry.confirm.mockRejectedValue(new ConnectError('refused', code))

				await sut.confirmEntry()

				expect(sut.step).toBe('refused')
				expect(sut.message).toEqual({ key: 'newLotteryEntry.refused.other' })
				expect(sut.canTryAgain).toBe(true)

				// A new card authorization is opened for the next attempt.
				sut.tryAgain()
				expect(sut.step).toBe('personal-details')
				await sut.toPayment()
				expect(mockEntry.authorizeCard).toHaveBeenCalledTimes(2)
				expect(sut.cardConfirmed).toBe(false)
			},
		)

		it("does not count the fan's entry for another date of the sale", async () => {
			const sut = await toPayment()
			mockEntry.confirm.mockRejectedValue(
				new ConnectError('refused', Code.FailedPrecondition),
			)
			mockEntry.listByTicketSale.mockResolvedValue([
				entered({ ticketStockId: 'stock-of-another-date' }),
			])

			await sut.confirmEntry()

			expect(sut.message).toEqual({ key: 'newLotteryEntry.refused.other' })
		})

		it('says the fan holds another seat type of the date', async () => {
			const sut = await toPayment()
			mockEntry.confirm.mockRejectedValue(
				new ConnectError('refused', Code.FailedPrecondition),
			)
			mockHeldSeatTypes.heldTickets.mockResolvedValue({
				stock: A_SEAT,
				count: 2,
			})

			await sut.confirmEntry()

			expect(sut.step).toBe('refused')
			expect(sut.message).toEqual({
				key: 'newLotteryEntry.refused.otherSeatType',
				params: { seatType: 'A席' },
			})
		})

		it('says the per-account limit would be exceeded', async () => {
			const sut = await toPayment()
			mockEntry.confirm.mockRejectedValue(
				new ConnectError('refused', Code.FailedPrecondition),
			)
			// 3 S席 held already, and 2 more would make 5 over the limit of 4.
			mockHeldSeatTypes.heldTickets.mockResolvedValue({
				stock: S_SEAT,
				count: 3,
			})

			await sut.confirmEntry()

			expect(sut.message).toEqual({
				key: 'newLotteryEntry.refused.limit',
				params: { limit: 4 },
			})
		})

		it('says the entry was not made when the entry read fails', async () => {
			const sut = await toPayment()
			mockEntry.confirm.mockRejectedValue(
				new ConnectError('refused', Code.FailedPrecondition),
			)
			mockEntry.listByTicketSale.mockRejectedValue(new Error('offline'))

			await sut.confirmEntry()

			expect(sut.step).toBe('refused')
			expect(sut.message).toEqual({ key: 'newLotteryEntry.refused.other' })
		})
	})

	describe('verification gate', () => {
		it('parks an unverified fan when the sale requires verification', async () => {
			mockSale.listByEvent.mockResolvedValue(
				tickets(presale({ verificationRequirement: 'verifiedAny' })),
			)
			const sut = await open()

			expect(mockIdentityVerifications.get).toHaveBeenCalledOnce()
			expect(sut.step).toBe('verify-required')
			await sut.goToVerify()
			expect(mockRouter.load).toHaveBeenCalledWith('/settings')
		})

		it('lets a verified fan straight into the count step', async () => {
			mockSale.listByEvent.mockResolvedValue(
				tickets(presale({ verificationRequirement: 'verifiedAny' })),
			)
			mockIdentityVerifications.get.mockResolvedValue({
				method: 'driverLicence',
				status: 'active',
			})
			const sut = await open()
			expect(sut.step).toBe('count')
		})

		it('parks a fan verified by driver licence when the sale is JPKI only', async () => {
			mockSale.listByEvent.mockResolvedValue(
				tickets(presale({ verificationRequirement: 'jpkiOnly' })),
			)
			mockIdentityVerifications.get.mockResolvedValue({
				method: 'driverLicence',
				status: 'active',
			})
			const sut = await open()
			expect(sut.step).toBe('verify-required')
		})

		it('does not read the status when the sale requires none', async () => {
			const sut = await open()
			expect(mockIdentityVerifications.get).not.toHaveBeenCalled()
			expect(sut.step).toBe('count')
		})

		it('proceeds when the status read fails (the server checks it at AuthorizeCard)', async () => {
			mockSale.listByEvent.mockResolvedValue(
				tickets(presale({ verificationRequirement: 'verifiedAny' })),
			)
			mockIdentityVerifications.get.mockRejectedValue(new Error('UNAVAILABLE'))
			const sut = await open()
			expect(sut.step).toBe('count')
		})
	})

	describe('referral code', () => {
		const DAY = 24 * 60 * 60 * 1000

		/** Keep a code the way the concert page does, `daysAgo` days before now. */
		function keptCode(code: string, seriesId: string, daysAgo: number): void {
			localStorage.setItem(
				'referral',
				JSON.stringify({
					code,
					seriesId,
					expireTime: Date.now() - daysAgo * DAY + 7 * DAY,
				}),
			)
		}

		afterEach(() => {
			localStorage.removeItem('referral')
		})

		/** The code the last AuthorizeCard sent. */
		function authorizedWith(): unknown {
			return mockEntry.authorizeCard.mock.calls.at(-1)?.[5]
		}

		it('sends the code kept for the same Series yesterday', async () => {
			// @spec components/infrastructure/fan/web/route/new-lottery-entry "Entry from a referral link"
			keptCode('member-a', 's1', 1)
			const sut = await toPayment()

			expect(authorizedWith()).toBe('member-a')
			// Confirming leaves the kept code on the device.
			await sut.confirmEntry()
			expect(sut.step).toBe('done')
			expect(localStorage.getItem('referral')).not.toBeNull()
		})

		it('sends no code kept for another Series', async () => {
			// @spec components/infrastructure/fan/web/route/new-lottery-entry "Another Series"
			keptCode('member-a', 's-other', 1)
			await toPayment()

			expect(mockEntry.authorizeCard).toHaveBeenCalledOnce()
			expect(authorizedWith()).toBeUndefined()
		})

		it('sends no code once it has expired', async () => {
			// @spec components/infrastructure/fan/web/route/new-lottery-entry "Code expired"
			keptCode('member-a', 's1', 8)
			await toPayment()

			expect(mockEntry.authorizeCard).toHaveBeenCalledOnce()
			expect(authorizedWith()).toBeUndefined()
		})
	})
})

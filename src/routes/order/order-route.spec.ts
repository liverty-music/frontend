import {
	OrderSchema,
	OrderStatus,
} from '@buf/liverty-music_schema.bufbuild_es/liverty_music/entity/v1/order_pb.js'
import {
	TicketSchema,
	TicketStatus,
} from '@buf/liverty-music_schema.bufbuild_es/liverty_music/entity/v1/ticket_pb.js'
import { create } from '@bufbuild/protobuf'
import { Code, ConnectError } from '@connectrpc/connect'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// ── Mocks ──────────────────────────────────────────────────────────────────

const mockLogger = {
	scopeTo: () => ({
		info: vi.fn(),
		warn: vi.fn(),
		error: vi.fn(),
		debug: vi.fn(),
	}),
}

const mockOrderClient = {
	get: vi.fn(),
}

const mockTicketClient = {
	list: vi.fn(async () => []),
}

const mockUserStore: {
	current: Record<string, string> | undefined
	currentLanguage: string
} = {
	currentLanguage: 'ja',
	current: {
		id: 'user-1',
		fullName: '山田 花子',
		phoneNumber: '+819012345678',
	},
}

vi.mock('aurelia', async (importOriginal) => {
	const actual = await importOriginal<typeof import('aurelia')>()
	return {
		...actual,
		resolve: vi.fn((token: unknown) => {
			const map: Record<string, unknown> = {
				ILogger: mockLogger,
				IOrderRpcClient: mockOrderClient,
				ITicketRpcClient: mockTicketClient,
				IConcertRpcClient: { get: vi.fn(() => new Promise(() => {})) },
				IUserStore: mockUserStore,
			}
			const tokenAny = token as { friendlyName?: string }
			return map[tokenAny.friendlyName ?? ''] ?? {}
		}),
	}
})

import { OrderRoute } from './order-route'

// Flush pending microtasks (loading() kicks off an async load()).
const flush = () => new Promise((r) => setTimeout(r, 0))

/**
 * Build a minimal proto Order for testing.
 */
function makeOrder(overrides: Partial<Parameters<typeof create>[1]> = {}) {
	return create(OrderSchema, {
		id: { value: 'order-1' },
		status: OrderStatus.PAID,
		amount: BigInt(10000),
		currency: 'JPY',
		payment: {
			cardBrand: 'visa',
			cardLast4: '4242',
		},
		...overrides,
	})
}

async function makeSut(orderId = 'order-1'): Promise<OrderRoute> {
	const sut = new OrderRoute()
	sut.loading({ orderId })
	await flush()
	return sut
}

describe('OrderRoute', () => {
	beforeEach(() => {
		vi.clearAllMocks()
		mockTicketClient.list.mockResolvedValue([])
	})

	// ── Step transitions ──────────────────────────────────────────────────────

	describe('step transitions', () => {
		it('shows loaded when getOrder returns a paid order', async () => {
			mockOrderClient.get.mockResolvedValue(makeOrder())
			const sut = await makeSut()
			expect(sut.step).toBe('loaded')
			expect(sut.order?.statusKind).toBe('paid')
		})

		it('shows loaded with refunded statusKind when ORDER_STATUS_REFUNDED', async () => {
			mockOrderClient.get.mockResolvedValue(
				makeOrder({ status: OrderStatus.REFUNDED }),
			)
			const sut = await makeSut()
			expect(sut.step).toBe('loaded')
			expect(sut.order?.statusKind).toBe('refunded')
		})

		it('shows loaded with void statusKind when ORDER_STATUS_VOID', async () => {
			mockOrderClient.get.mockResolvedValue(
				makeOrder({ status: OrderStatus.VOID }),
			)
			const sut = await makeSut()
			expect(sut.step).toBe('loaded')
			expect(sut.order?.statusKind).toBe('void')
		})

		it('shows loaded with pending statusKind when ORDER_STATUS_PENDING', async () => {
			mockOrderClient.get.mockResolvedValue(
				makeOrder({ status: OrderStatus.PENDING }),
			)
			const sut = await makeSut()
			expect(sut.order?.statusKind).toBe('pending')
		})

		it('fails safe: UNSPECIFIED/unknown status is NOT rendered as paid', async () => {
			mockOrderClient.get.mockResolvedValue(
				makeOrder({ status: OrderStatus.UNSPECIFIED }),
			)
			const sut = await makeSut()
			expect(sut.step).toBe('loaded')
			expect(sut.order?.statusKind).toBe('unknown')
			expect(sut.order?.statusKind).not.toBe('paid')
		})

		it('shows notfound when getOrder throws ConnectError NotFound', async () => {
			mockOrderClient.get.mockRejectedValue(
				new ConnectError('not found', Code.NotFound),
			)
			const sut = await makeSut()
			expect(sut.step).toBe('notfound')
		})

		it('shows error state on unexpected failure', async () => {
			mockOrderClient.get.mockRejectedValue(new Error('network failure'))
			const sut = await makeSut()
			expect(sut.step).toBe('error')
			expect(sut.errorKey).toBe('order.error.load')
		})
	})

	// ── Ticket filtering ──────────────────────────────────────────────────────

	describe('ticket filtering', () => {
		it('includes only tickets whose orderId matches the current orderId', async () => {
			mockOrderClient.get.mockResolvedValue(makeOrder())
			const rawTickets = [
				create(TicketSchema, {
					id: { value: 't-1' },
					orderId: { value: 'order-1' },
					eventId: { value: 'event-1' },
					status: TicketStatus.ISSUED,
					resaleWithoutConsentProhibited: true,
				}),
				create(TicketSchema, {
					id: { value: 't-2' },
					orderId: { value: 'order-OTHER' },
					eventId: { value: 'event-2' },
					status: TicketStatus.ISSUED,
					resaleWithoutConsentProhibited: false,
				}),
			]
			mockTicketClient.list.mockResolvedValue(rawTickets)
			const sut = await makeSut('order-1')
			expect(sut.step).toBe('loaded')
			expect(sut.tickets).toHaveLength(1)
			expect(sut.tickets[0].id).toBe('t-1')
		})

		it('shows voided tickets for a refunded order (tickets.length > 0)', async () => {
			mockOrderClient.get.mockResolvedValue(
				makeOrder({ status: OrderStatus.REFUNDED }),
			)
			const rawTickets = [
				create(TicketSchema, {
					id: { value: 't-voided' },
					orderId: { value: 'order-1' },
					eventId: { value: 'event-1' },
					status: TicketStatus.VOIDED,
					resaleWithoutConsentProhibited: true,
				}),
			]
			mockTicketClient.list.mockResolvedValue(rawTickets)
			const sut = await makeSut('order-1')
			expect(sut.step).toBe('loaded')
			expect(sut.order?.statusKind).toBe('refunded')
			expect(sut.tickets).toHaveLength(1)
			expect(sut.tickets[0].isVoided).toBe(true)
		})

		it("shows the User's current full name and phone number on each ticket", async () => {
			mockOrderClient.get.mockResolvedValue(makeOrder())
			mockTicketClient.list.mockResolvedValue([
				create(TicketSchema, {
					id: { value: 't-1' },
					orderId: { value: 'order-1' },
					status: TicketStatus.ISSUED,
				}),
			])
			const sut = await makeSut('order-1')
			expect(sut.tickets[0].fullName).toBe('山田 花子')
			expect(sut.tickets[0].phoneNumber).toBe('090-1234-5678')
		})

		it('has empty tickets array when no tickets belong to this order', async () => {
			mockOrderClient.get.mockResolvedValue(makeOrder())
			mockTicketClient.list.mockResolvedValue([])
			const sut = await makeSut()
			expect(sut.tickets).toHaveLength(0)
		})
	})

	// ── View mapping ──────────────────────────────────────────────────────────

	describe('order view mapping', () => {
		it('maps amount to formatted JPY string', async () => {
			mockOrderClient.get.mockResolvedValue(
				makeOrder({ amount: BigInt(15000) }),
			)
			const sut = await makeSut()
			const order = sut.order as NonNullable<typeof sut.order>
			expect(sut.formatAmount(order.amount, order.currency)).toContain('15,000')
		})

		it('maps card brand and last4 when present', async () => {
			mockOrderClient.get.mockResolvedValue(
				makeOrder({ payment: { cardBrand: 'mastercard', cardLast4: '1234' } }),
			)
			const sut = await makeSut()
			expect(sut.order?.cardBrand).toBe('mastercard')
			expect(sut.order?.cardLast4).toBe('1234')
		})

		it('sets empty cardLast4 when payment is absent', async () => {
			const orderNoPayment = create(OrderSchema, {
				id: { value: 'order-1' },
				status: OrderStatus.PAID,
				amount: BigInt(5000),
				currency: 'JPY',
			})
			mockOrderClient.get.mockResolvedValue(orderNoPayment)
			const sut = await makeSut()
			expect(sut.order?.cardLast4).toBe('')
		})
	})

	// ── Status label keys ──────────────────────────────────────────────────────

	describe('statusKey', () => {
		it.each([
			[OrderStatus.PAID, 'order.status.paid'],
			[OrderStatus.REFUNDED, 'order.status.refunded'],
			[OrderStatus.PENDING, 'order.status.pending'],
			[OrderStatus.VOID, 'order.status.void'],
			// Fail-safe: an unread status is never shown as paid.
			[OrderStatus.UNSPECIFIED, 'order.status.unknown'],
		])('names the label of status %s', async (status, key) => {
			mockOrderClient.get.mockResolvedValue(makeOrder({ status }))
			const sut = await makeSut()
			expect(sut.statusKey).toBe(key)
		})

		it('is empty when no order is loaded', () => {
			expect(new OrderRoute().statusKey).toBe('')
		})
	})

	describe('statusTone', () => {
		it.each([
			[OrderStatus.PAID, 'positive'],
			[OrderStatus.VOID, 'error'],
			[OrderStatus.REFUNDED, 'neutral'],
			[OrderStatus.PENDING, 'neutral'],
			[OrderStatus.UNSPECIFIED, 'neutral'],
		])('gives status %s the %s tone', async (status, tone) => {
			mockOrderClient.get.mockResolvedValue(makeOrder({ status }))
			const sut = await makeSut()
			expect(sut.statusTone).toBe(tone)
		})

		it('is neutral when no order is loaded', () => {
			expect(new OrderRoute().statusTone).toBe('neutral')
		})
	})

	describe('ticketStatusKey', () => {
		it.each([
			[true, false, 'order.tickets.status.issued'],
			[false, true, 'order.tickets.status.voided'],
			[false, false, 'order.tickets.status.unknown'],
		])('issued %s, voided %s → %s', (isIssued, isVoided, key) => {
			expect(
				new OrderRoute().ticketStatusKey({
					id: 't-1',
					fullName: '山田太郎',
					phoneNumber: '090',
					issueTime: null,
					isIssued,
					isVoided,
					resaleWithoutConsentProhibited: false,
				}),
			).toBe(key)
		})
	})

	// ── Tones ──────────────────────────────────────────────────────────────────

	describe('ticketTone', () => {
		it.each([
			[true, false, 'positive'],
			[false, true, 'neutral'],
			[false, false, 'neutral'],
		])('issued %s, voided %s → %s', (isIssued, isVoided, tone) => {
			expect(
				new OrderRoute().ticketTone({
					id: 't-1',
					fullName: '山田太郎',
					phoneNumber: '090',
					issueTime: null,
					isIssued,
					isVoided,
					resaleWithoutConsentProhibited: false,
				}),
			).toBe(tone)
		})
	})

	// @spec components/infrastructure/fan/web/global/i18n "Date formatting follows active locale"
	describe('in English', () => {
		beforeEach(() => {
			mockUserStore.currentLanguage = 'en'
		})

		afterEach(() => {
			mockUserStore.currentLanguage = 'ja'
		})

		it('writes the paid date and the yen total in English', async () => {
			mockOrderClient.get.mockResolvedValue(makeOrder())
			const sut = await makeSut()

			expect(sut.formatDate(new Date(2026, 8, 1, 12))).toBe('September 1, 2026')
			expect(sut.formatAmount(10000, 'JPY')).toBe('¥10,000')
		})
	})

	// ── formatDate helper ─────────────────────────────────────────────────────

	describe('formatDate', () => {
		it('returns — when date is null', () => {
			const sut = new OrderRoute()
			expect(sut.formatDate(null)).toBe('—')
		})

		it('returns a non-empty Japanese locale string for a valid date', () => {
			const sut = new OrderRoute()
			const result = sut.formatDate(new Date('2026-09-01T00:00:00Z'))
			expect(result).not.toBe('—')
			expect(result.length).toBeGreaterThan(0)
		})
	})

	// ── orderId param handling ─────────────────────────────────────────────────

	describe('loading() param handling', () => {
		it('reads orderId from route params', async () => {
			mockOrderClient.get.mockResolvedValue(
				makeOrder({ id: { value: 'order-abc' } }),
			)
			const sut = new OrderRoute()
			sut.loading({ orderId: 'order-abc' })
			await flush()
			expect(mockOrderClient.get).toHaveBeenCalledWith(
				'order-abc',
				expect.anything(),
			)
		})
	})

	// ── AbortController cleanup ───────────────────────────────────────────────

	describe('detaching', () => {
		it('aborts any in-flight request on detach', () => {
			mockOrderClient.get.mockResolvedValue(makeOrder())
			const sut = new OrderRoute()
			sut.loading({ orderId: 'order-1' })
			const abortSpy = vi.spyOn(AbortController.prototype, 'abort')
			sut.detaching()
			expect(abortSpy).toHaveBeenCalled()
		})
	})

	// ── Error retry ───────────────────────────────────────────────────────────

	describe('error retry', () => {
		it('clears the error and reloads when load() is called again', async () => {
			mockOrderClient.get.mockRejectedValueOnce(new Error('boom'))
			const sut = await makeSut()
			expect(sut.step).toBe('error')

			mockOrderClient.get.mockResolvedValue(makeOrder())
			await sut.load()
			expect(sut.step).toBe('loaded')
			expect(sut.errorKey).toBe('')
		})
	})
})

import type { Params } from '@aurelia/router'
import type { Order } from '@buf/liverty-music_schema.bufbuild_es/liverty_music/entity/v1/order_pb.js'
import { OrderStatus } from '@buf/liverty-music_schema.bufbuild_es/liverty_music/entity/v1/order_pb.js'
import type { Ticket } from '@buf/liverty-music_schema.bufbuild_es/liverty_music/entity/v1/ticket_pb.js'
import { TicketStatus } from '@buf/liverty-music_schema.bufbuild_es/liverty_music/entity/v1/ticket_pb.js'
import { timestampDate } from '@bufbuild/protobuf/wkt'
import { Code, ConnectError } from '@connectrpc/connect'
import { computed, ILogger, resolve } from 'aurelia'

import { IConcertRpcClient } from '../../adapter/rpc/client/concert-client'
import { IOrderRpcClient } from '../../adapter/rpc/client/order-client'
import { ITicketRpcClient } from '../../adapter/rpc/client/ticket-client'
import { type FailureCause, failureCause } from '../../failure/failure-cause'
import {
	displayLanguage,
	formatEventDay,
} from '../../lib/time-format/time-format'
import { toDomesticDisplay } from '../../lib/to-e164'
import { IUserStore } from '../../services/user-store'
import {
	type ConcertPageConcert,
	eventFromConcert,
	eventTimesText,
	performerNames,
} from '../concert/concert-page'

/**
 * Discrete UI phases of the Order detail view.
 *   - `loading`   — the initial round-trips are in flight.
 *   - `notfound`  — the order does not belong to the caller (non-revealing).
 *   - `error`     — the load failed; `cause` says why.
 *   - `loaded`    — the order + its tickets are present; drives the render.
 */
export type OrderViewStep = 'loading' | 'notfound' | 'error' | 'loaded'

/** The state of the Event's own read, which never holds back the order. */
export type OrderEventState = 'loading' | 'loaded' | 'unavailable'

/**
 * The visual bucket for order status used by the template. Derived from
 * `OrderStatus`:
 *   - `paid`      — ORDER_STATUS_PAID (normal, tickets issued)
 *   - `refunded`  — ORDER_STATUS_REFUNDED (event cancelled / refund issued)
 *   - `failed`    — ORDER_STATUS_FAILED (issuance failed, refunded automatically)
 */
export type OrderStatusKind =
	'paid' | 'refunded' | 'pending' | 'void' | 'unknown'

/**
 * Plain view model for the order's payment details. Proto objects are mapped
 * here — the template does not leak proto API calls.
 */
export interface OrderView {
	id: string
	statusKind: OrderStatusKind
	/** Total amount in `currency`. */
	amount: number
	/** E.g. "JPY" */
	currency: string
	/** Displayable card brand, e.g. "visa" — empty string when unavailable. */
	cardBrand: string
	/** Last four digits of the card — empty string when unavailable. */
	cardLast4: string
	payTime: Date | null
}

/**
 * Plain view model for a single issued ticket colocated with this order.
 * Mirrors TicketView in tickets-route so the two presentations stay consistent
 * without extracting a shared component this pass.
 * TODO(refactor): extract shared ticket-card component used by both routes.
 */
export interface OrderTicketView {
	id: string
	/** The fan's full name as their User currently records it. */
	fullName: string
	/**
	 * The fan's phone number as their User currently records it, in the
	 * domestic form a fan in Japan writes.
	 */
	phoneNumber: string
	issueTime: Date | null
	isIssued: boolean
	isVoided: boolean
	resaleWithoutConsentProhibited: boolean
}

/**
 * Fan-facing Order detail route (roadmap ⑤, §5.1 + §5.2).
 *
 * Loads the caller's order identified by `orderId` from the URL and
 * its associated issued covered tickets, then renders:
 *   - **The Event** the tickets admit to, read after the order. An Order is of
 *     one TicketStock, so all its tickets have the same Event.
 *   - **§5.1 Payment result**: tax-inclusive (税込) total, payment status
 *     (支払済み / 返金済み / 失敗), card brand + •••• last4, paid date.
 *   - **§5.1 Issued tickets**: per-ticket full name, issued date, status,
 *     特定興行入場券 resale-prohibition notice. Voided tickets de-emphasised.
 *   - **§5.2 Refund/cancellation status**: prominent 返金済み banner when
 *     ORDER_STATUS_REFUNDED; distinct 失敗 state when ORDER_STATUS_FAILED.
 *
 * Note: `Order.amount` is a bigint (proto int64 in JPY). It is safely
 * converted to Number for display (JPY yen values fit within Number.MAX_SAFE_INTEGER).
 */
export class OrderRoute {
	// ── Route params ──────────────────────────────────────────────────────────
	public orderId = ''

	// ── View state ────────────────────────────────────────────────────────────
	public step: OrderViewStep = 'loading'
	/** Why the last read failed, for the page error. */
	public cause: FailureCause = 'service'
	public order: OrderView | null = null
	public tickets: OrderTicketView[] = []
	public eventState: OrderEventState = 'loading'
	public event: ConcertPageConcert | null = null
	/** The Event of this order's tickets; '' when the order has no ticket. */
	private eventId = ''

	private readonly logger = resolve(ILogger).scopeTo('OrderRoute')
	private readonly orderClient = resolve(IOrderRpcClient)
	private readonly ticketClient = resolve(ITicketRpcClient)
	private readonly concertClient = resolve(IConcertRpcClient)
	private readonly userStore = resolve(IUserStore)
	private abortController: AbortController | null = null

	public loading(params: Params): void {
		if (params.orderId) this.orderId = String(params.orderId)
		// Abort any stale in-flight request so it can never write into a new
		// activation of this VM instance (params-only re-navigation).
		this.abortController?.abort()
		this.abortController = new AbortController()
		void this.load()
	}

	public detaching(): void {
		this.abortController?.abort()
	}

	/**
	 * Fetches the order and all caller tickets, filtering to this order's issued
	 * tickets. NotFound → `notfound`; any other non-abort failure → `error`.
	 * On success the view objects are populated and step flips to `loaded`.
	 */
	public async load(): Promise<void> {
		// A page error stays while it tries again.
		if (this.step !== 'error') this.step = 'loading'
		this.eventId = ''
		this.event = null
		try {
			// Fetch order and tickets in parallel to minimize latency.
			const [rawOrder, allTickets] = await Promise.all([
				this.orderClient.get(this.orderId, this.abortController?.signal),
				this.ticketClient.list(this.abortController?.signal),
			])
			this.order = this.toOrderView(rawOrder)
			const tickets = allTickets.filter(
				(t) => t.orderId?.value === this.orderId,
			)
			this.tickets = tickets.map((t) => this.toTicketView(t))
			this.eventId = tickets[0]?.eventId?.value ?? ''
			this.step = 'loaded'
			if (this.eventId) void this.loadEvent()
		} catch (err) {
			if ((err as Error).name === 'AbortError') return
			if (err instanceof ConnectError && err.code === Code.NotFound) {
				// Non-revealing: the order either does not exist or does not belong
				// to the caller. Show a generic "not found" state.
				this.step = 'notfound'
				return
			}
			this.logger.error('Order / ticket read failed', { error: err })
			this.cause = failureCause(err)
			this.step = 'error'
		}
	}

	/**
	 * Reads the Event of the order's tickets. A failure is its own state: the
	 * payment and the tickets stay shown.
	 */
	public async loadEvent(): Promise<void> {
		this.eventState = 'loading'
		const signal = this.abortController?.signal
		try {
			const event = eventFromConcert(
				await this.concertClient.get(this.eventId, signal),
			)
			// A later activation owns the view now.
			if (signal?.aborted) return
			this.event = event
			this.eventState = event ? 'loaded' : 'unavailable'
		} catch (err) {
			if (signal?.aborted) return
			this.logger.warn('Event read failed', { error: err })
			this.eventState = 'unavailable'
		}
	}

	// ── Derived / mapping helpers ─────────────────────────────────────────────

	public get performers(): string {
		return this.event ? performerNames(this.event) : ''
	}

	/** The Event's date at its Venue, with weekday and year. */
	public get eventDate(): string {
		return this.event
			? formatEventDay(
					this.event.localDate,
					displayLanguage(this.userStore.currentLanguage),
				)
			: ''
	}

	/** The start time at the Venue and its zone text; '' without a start time. */
	public get eventStart(): { time: string; zone: string } {
		if (!this.event?.startTime) return { time: '', zone: '' }
		const { start, zone } = eventTimesText(
			{ ...this.event, openTime: undefined },
			this.userStore.currentLanguage,
		)
		return { time: start, zone }
	}

	private toOrderView(o: Order): OrderView {
		return {
			id: o.id?.value ?? '',
			statusKind: this.orderStatusKind(o.status),
			// JPY yen values are whole numbers well within Number.MAX_SAFE_INTEGER.
			amount: Number(o.amount),
			currency: o.currency,
			cardBrand: o.payment?.cardBrand ?? '',
			cardLast4: o.payment?.cardLast4 ?? '',
			payTime: o.payTime ? timestampDate(o.payTime) : null,
		}
	}

	private toTicketView(t: Ticket): OrderTicketView {
		const user = this.userStore.current
		return {
			id: t.id?.value ?? '',
			fullName: user?.fullName ?? '',
			phoneNumber: user?.phoneNumber ? toDomesticDisplay(user.phoneNumber) : '',
			issueTime: t.issueTime ? timestampDate(t.issueTime) : null,
			isIssued: t.status === TicketStatus.ISSUED,
			isVoided: t.status === TicketStatus.VOIDED,
			resaleWithoutConsentProhibited: t.resaleWithoutConsentProhibited,
		}
	}

	private orderStatusKind(status: OrderStatus): OrderStatusKind {
		// Fail SAFE: only an explicit PAID renders as paid. Anything else —
		// REFUNDED, PENDING, VOID, the proto3 zero value ORDER_STATUS_UNSPECIFIED (the
		// decode default for an unset/unknown field), or a future backend status —
		// must NOT render the "支払済み" badge, so an unconfirmed order never looks
		// paid (mirrors the unverified-degrade convention in identity-verification-mapper).
		switch (status) {
			case OrderStatus.PAID:
				return 'paid'
			case OrderStatus.REFUNDED:
				return 'refunded'
			case OrderStatus.PENDING:
				return 'pending'
			case OrderStatus.VOID:
				return 'void'
			default:
				return 'unknown'
		}
	}

	/** The total as money in the fan's language, e.g. "¥10,000". */
	// `@computed`, here and on `formatDate`: the template calls them, and they
	// read the language, which a method call would not otherwise follow.
	@computed
	public formatAmount(amount: number, currency: string): string {
		try {
			return new Intl.NumberFormat(this.userStore.currentLanguage, {
				style: 'currency',
				currency: currency || 'JPY',
			}).format(amount)
		} catch {
			// Fallback if an unknown currency is passed.
			return `${amount}`
		}
	}

	/**
	 * Translation key of the order status label; empty before the order is read.
	 */
	public get statusKey(): string {
		return this.order ? `order.status.${this.order.statusKind}` : ''
	}

	/**
	 * Tone of the order status label: paid is the state the fan is after, a
	 * void order failed, and every other state needs nothing from the fan.
	 */
	public get statusTone(): 'positive' | 'error' | 'neutral' {
		switch (this.order?.statusKind) {
			case 'paid':
				return 'positive'
			case 'void':
				return 'error'
			default:
				return 'neutral'
		}
	}

	/** Translation key of a ticket's status label. */
	public ticketStatusKey(ticket: OrderTicketView): string {
		if (ticket.isIssued) return 'order.tickets.status.issued'
		if (ticket.isVoided) return 'order.tickets.status.voided'
		return 'order.tickets.status.unknown'
	}

	/** Tone of a ticket's status label: an issued ticket is the one to use. */
	public ticketTone(ticket: OrderTicketView): 'positive' | 'neutral' {
		return ticket.isIssued ? 'positive' : 'neutral'
	}

	/**
	 * A date in the fan's language, or `—` when unavailable.
	 */
	@computed
	public formatDate(date: Date | null): string {
		if (!date) return '—'
		return date.toLocaleDateString(this.userStore.currentLanguage, {
			year: 'numeric',
			month: 'long',
			day: 'numeric',
		})
	}
}

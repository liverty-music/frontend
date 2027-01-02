import type { Params } from '@aurelia/router'
import { Code } from '@connectrpc/connect'
import { computed, ILogger, resolve } from 'aurelia'

import {
	IConcertRpcClient,
	IOrderRpcClient,
	ITicketRpcClient,
} from '../../adapter/rpc/clients'
import { rpcErrorCode } from '../../adapter/rpc/rpc-error'
import type { Order } from '../../entities/order'
import type { Ticket } from '../../entities/ticket'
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
 *     (支払済み / 返金済み …), card brand + •••• last4, paid date.
 *   - **§5.1 Issued tickets**: per-ticket full name, issued date, status,
 *     特定興行入場券 resale-prohibition notice. Voided tickets de-emphasised.
 *   - **§5.2 Refund/cancellation status**: prominent 返金済み banner when
 *     the Order is refunded.
 */
export class OrderRoute {
	// ── Route params ──────────────────────────────────────────────────────────
	public orderId = ''

	// ── View state ────────────────────────────────────────────────────────────
	public step: OrderViewStep = 'loading'
	/** Why the last read failed, for the page error. */
	public cause: FailureCause = 'service'
	/** Why the Event's own read failed, for the page error in its place. */
	public eventCause: FailureCause = 'service'
	public order: Order | null = null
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
		this.eventState = 'loading'
		try {
			// Fetch order and tickets in parallel to minimize latency.
			const [order, allTickets] = await Promise.all([
				this.orderClient.get(this.orderId, this.abortController?.signal),
				this.ticketClient.list(this.abortController?.signal),
			])
			this.order = order
			const tickets = allTickets.filter((t) => t.orderId === this.orderId)
			this.tickets = tickets.map((t) => this.toTicketView(t))
			this.eventId = tickets[0]?.eventId ?? ''
			this.step = 'loaded'
			if (this.eventId) void this.loadEvent()
		} catch (err) {
			if ((err as Error).name === 'AbortError') return
			if (rpcErrorCode(err) === Code.NotFound) {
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
		// Its page error stays while it tries again.
		if (this.eventState !== 'unavailable') this.eventState = 'loading'
		const signal = this.abortController?.signal
		try {
			const event = eventFromConcert(
				await this.concertClient.get(this.eventId, signal),
			)
			// A later activation owns the view now.
			if (signal?.aborted) return
			this.event = event
			this.eventCause = 'service'
			this.eventState = event ? 'loaded' : 'unavailable'
		} catch (err) {
			if (signal?.aborted) return
			this.logger.warn('Event read failed', { error: err })
			this.eventCause = failureCause(err)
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

	private toTicketView(t: Ticket): OrderTicketView {
		const user = this.userStore.current
		return {
			id: t.id,
			fullName: user?.fullName ?? '',
			phoneNumber: user?.phoneNumber ? toDomesticDisplay(user.phoneNumber) : '',
			issueTime: t.issueTime,
			isIssued: t.status === 'issued',
			isVoided: t.status === 'voided',
			resaleWithoutConsentProhibited: t.resaleWithoutConsentProhibited,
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
		return this.order ? `order.status.${this.order.status}` : ''
	}

	/**
	 * Tone of the order status label: paid is the state the fan is after, a
	 * void order failed, and every other state needs nothing from the fan.
	 */
	public get statusTone(): 'positive' | 'error' | 'neutral' {
		switch (this.order?.status) {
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

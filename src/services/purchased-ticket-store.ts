import type { Ticket } from '@buf/liverty-music_schema.bufbuild_es/liverty_music/entity/v1/ticket_pb.js'
import { TicketStatus } from '@buf/liverty-music_schema.bufbuild_es/liverty_music/entity/v1/ticket_pb.js'
import { DI, IEventAggregator, ILogger, observable, resolve } from 'aurelia'

import { ITicketRpcClient } from '../adapter/rpc/client/ticket-client'
import { IAuthService } from './auth-service'
import { SignedOut } from './events/signed-out'

export const IPurchasedTicketStore = DI.createInterface<IPurchasedTicketStore>(
	'IPurchasedTicketStore',
	(x) => x.singleton(PurchasedTicketStore),
)

export interface IPurchasedTicketStore extends PurchasedTicketStore {}

/**
 * Count Issued tickets per event id. Voided (and any other non-Issued) tickets
 * are not counted, so a refunded purchase never shows as purchased.
 */
export function countIssuedByEvent(
	tickets: readonly Ticket[],
): Map<string, number> {
	const counts = new Map<string, number>()
	for (const t of tickets) {
		const eventId = t.eventId?.value
		if (!eventId || t.status !== TicketStatus.ISSUED) continue
		counts.set(eventId, (counts.get(eventId) ?? 0) + 1)
	}
	return counts
}

/**
 * The Orders of the Issued tickets per event id: the fan's Paid Orders,
 * whose TicketStock says which seat type the fan holds for the event.
 */
export function issuedOrderIdsByEvent(
	tickets: readonly Ticket[],
): Map<string, string[]> {
	const ids = new Map<string, string[]>()
	for (const t of tickets) {
		const eventId = t.eventId?.value
		const orderId = t.orderId?.value
		if (!eventId || !orderId || t.status !== TicketStatus.ISSUED) continue
		const list = ids.get(eventId) ?? []
		if (!list.includes(orderId)) list.push(orderId)
		ids.set(eventId, list)
	}
	return ids
}

/**
 * Single observable owner of the signed-in fan's purchased (Issued) ticket
 * counts per event id. The Timetable's first-party cards and the concert page's
 * ticket section both read it, from one `TicketService.List` call per load.
 *
 * Reads are network-first. Guests have no tickets: an empty map, no RPC.
 * Cleared on sign-out so a next visitor on a shared browser never sees the
 * previous user's purchases.
 */
export class PurchasedTicketStore {
	private readonly logger = resolve(ILogger).scopeTo('PurchasedTicketStore')
	private readonly rpcClient = resolve(ITicketRpcClient)
	private readonly authService = resolve(IAuthService)
	private readonly ea = resolve(IEventAggregator)

	@observable public countByEvent: Map<string, number> = new Map()
	/** The Orders of the Issued tickets per event id. */
	private orderIdsByEvent: Map<string, string[]> = new Map()

	constructor() {
		this.ea.subscribe(SignedOut, () => this.clear())
	}

	/** Issued tickets the fan holds for one event (0 when none). */
	public countFor(eventId: string | undefined): number {
		return eventId ? (this.countByEvent.get(eventId) ?? 0) : 0
	}

	/** The Orders of the Issued tickets the fan holds for one event. */
	public orderIdsFor(eventId: string | undefined): readonly string[] {
		return eventId ? (this.orderIdsByEvent.get(eventId) ?? []) : []
	}

	/**
	 * Populate the store from the backend. Rejects when the RPC fails; callers
	 * that must not fail on it (the Timetable) fall back to an empty map.
	 */
	public async load(signal?: AbortSignal): Promise<Map<string, number>> {
		if (!this.authService.isAuthenticated) {
			this.orderIdsByEvent = new Map()
			this.countByEvent = new Map()
			return this.countByEvent
		}
		const tickets = await this.rpcClient.list(signal)
		this.orderIdsByEvent = issuedOrderIdsByEvent(tickets)
		this.countByEvent = countIssuedByEvent(tickets)
		return this.countByEvent
	}

	/** Clear all purchased-ticket state (sign-out). */
	public clear(): void {
		this.orderIdsByEvent = new Map()
		this.countByEvent = new Map()
		this.logger.info('Purchased ticket state cleared')
	}
}

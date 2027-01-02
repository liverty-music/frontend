/**
 * Where an issued ticket stands when read.
 *
 * @source proto/liverty_music/entity/v1/ticket.proto — TicketStatus
 */
export type TicketStatus = 'issued' | 'voided' | 'unknown'

/**
 * A covered ticket issued to the fan and bound to their account.
 *
 * @source proto/liverty_music/entity/v1/ticket.proto — Ticket
 */
export interface Ticket {
	readonly id: string
	readonly eventId: string
	readonly orderId: string
	/** The User holding the ticket. */
	readonly userId: string
	readonly resaleWithoutConsentProhibited: boolean
	readonly status: TicketStatus
	readonly issueTime: Date | null
	/** When the ticket's holder was admitted; null before. */
	readonly admitTime: Date | null
}

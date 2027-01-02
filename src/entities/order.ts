/**
 * Where an Order's payment stands when read. Anything the app does not know is
 * `unknown`, so an unconfirmed Order never looks paid.
 *
 * @source proto/liverty_music/entity/v1/order.proto — OrderStatus
 */
export type OrderStatus = 'paid' | 'refunded' | 'pending' | 'void' | 'unknown'

/**
 * The fan's purchase of tickets of one TicketStock.
 *
 * @source proto/liverty_music/entity/v1/order.proto — Order
 */
export interface Order {
	readonly id: string
	/** The TicketStock its tickets are of. */
	readonly ticketStockId: string
	readonly status: OrderStatus
	/** Total amount in `currency`. */
	readonly amount: number
	/** E.g. "JPY" */
	readonly currency: string
	/** Displayable card brand, e.g. "visa" — empty string when unavailable. */
	readonly cardBrand: string
	/** Last four digits of the card — empty string when unavailable. */
	readonly cardLast4: string
	readonly payTime: Date | null
}

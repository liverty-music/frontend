/**
 * The outline both sides of a ticket are cut to (ticket-card.css): rounded
 * corners, and a notch on each side edge where the stub tears off. The
 * stylesheet clips the DOM with it; what is drawn on a canvas reads it here
 * to cut the same shape.
 */
export interface TicketOutline {
	/** The corners' radius, in CSS pixels. */
	readonly radius: number
	/** How far down the ticket the notches are, 0-1 of its height. */
	readonly tear: number
	/** The notches' radius, in CSS pixels. */
	readonly notch: number
}

/** Read the outline from a side's computed style. */
export function ticketOutline(side: HTMLElement): TicketOutline {
	const style = getComputedStyle(side)
	const rootFontSize = Number.parseFloat(
		getComputedStyle(side.ownerDocument.documentElement).fontSize,
	)
	return {
		radius: Number.parseFloat(style.borderTopLeftRadius) || 0,
		tear: Number.parseFloat(style.getPropertyValue('--_tear')) / 100 || 0,
		notch:
			Number.parseFloat(style.getPropertyValue('--_notch')) * rootFontSize || 0,
	}
}

import { bindable, INode, resolve } from 'aurelia'

import type { FailureCause } from '../../../failure/failure-cause'
import {
	type ConcertPageConcert,
	eventTimesText,
	formatTabDate,
	googleCalendarUrl,
	googleMapsUrl,
	performerNames,
	prefectureLabel,
} from '../../concert/concert-page'
import type { StageMotion } from '../ticket-stage/ticket-stage'
import {
	isEventDay,
	type Nearness,
	type ShownTicketState,
} from '../ticket-view'

/** Dispatched with the ticket's id when the fan taps its row. */
export const TICKET_OPEN = 'ticket-open'
/** Dispatched when the fan taps the button that shows the entry QR code. */
export const CODE_OPEN = 'code-open'

/** One ticket's row, as the tickets screen words it. */
export interface TicketRow {
	readonly id: string
	/** The seat type's name, e.g. "S席", or '' before it is read. */
	readonly seatTypeName: string
	readonly state: ShownTicketState
	/** The state as shown, e.g. "未入場". */
	readonly stateLabel: string
	/** 未入場 is the ticket the fan can still use. */
	readonly tone: 'positive' | 'neutral'
	/** When an entered ticket was admitted, or ''. */
	readonly admitted: string
	/** What to do with the ticket now, e.g. タップして券を見る, or ''. */
	readonly line: string
	/**
	 * What the row's button opens, for a screen reader: the ticket's position
	 * and the event's title, e.g. "LIVE 20 のチケット 1 をバーチャルチケットで見る".
	 */
	readonly openLabel: string
}

/**
 * One event of the tickets screen as its stage (`ticket-stage`), then the date,
 * the venue and times with the map and calendar links, the button that shows
 * the entry QR code, and one row per ticket with its seat type, state and admit
 * time. A row opens its virtual ticket (`ticket-open`); the button dispatches
 * `code-open`. The eligible person's details and the ticket's actions are on
 * the virtual ticket, not here.
 *
 * A card with `moving` set runs its loops while it is on the screen.
 */
export class TicketEvent {
	/** The event, or null when its details could not be read. */
	@bindable public event: ConcertPageConcert | null = null
	/** Why the details could not be read, and the read that tries again. */
	@bindable public eventCause: FailureCause | null = null
	@bindable public readAgain: (() => Promise<unknown>) | undefined
	/** The id of the heading, which names the section. */
	@bindable public headingId = ''
	@bindable public rows: readonly TicketRow[] = []
	/** Whether the entry QR code can be shown for the event. */
	@bindable public offersCode = false
	/** The viewer's language, for the date and times. */
	@bindable public language = 'ja'
	@bindable public nearness: Nearness = { kind: 'none' }
	/** The card the stage moves for: the nearest event, with Animation on. */
	@bindable public moving = false

	private onScreen = true
	private observer?: IntersectionObserver

	private readonly host = resolve(INode) as HTMLElement

	public get performers(): string {
		return this.event ? performerNames(this.event) : ''
	}

	public get dateLabel(): string {
		return this.event ? formatTabDate(this.event, this.language) : ''
	}

	/** The event's year when it is not this one, else ''. */
	public get otherYear(): string {
		const year = this.event?.localDate.year
		return year && year !== new Date().getFullYear() ? String(year) : ''
	}

	public get eventDay(): boolean {
		return isEventDay(this.event)
	}

	public get motion(): StageMotion {
		if (!this.moving) return 'off'
		return this.onScreen ? 'running' : 'paused'
	}

	public attached(): void {
		this.observer = new IntersectionObserver(([entry]) => {
			this.onScreen = entry.isIntersecting
		})
		this.observer.observe(this.host)
	}

	public detaching(): void {
		this.observer?.disconnect()
		this.observer = undefined
	}

	public get times(): { open: string; start: string; zone: string } {
		return this.event
			? eventTimesText(this.event, this.language)
			: { open: '', start: '', zone: '' }
	}

	public get prefecture(): string {
		return this.event ? prefectureLabel(this.event, this.language) : ''
	}

	public get mapsUrl(): string {
		return this.event ? googleMapsUrl(this.event, this.language) : ''
	}

	public get calendarUrl(): string {
		return this.event ? googleCalendarUrl(this.event) : ''
	}

	public openTicket(row: TicketRow): void {
		this.host.dispatchEvent(
			new CustomEvent(TICKET_OPEN, {
				bubbles: true,
				detail: { ticketId: row.id },
			}),
		)
	}

	public openCode(): void {
		this.host.dispatchEvent(new CustomEvent(CODE_OPEN, { bubbles: true }))
	}
}

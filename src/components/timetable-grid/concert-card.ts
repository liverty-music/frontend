import { bindable, INode, resolve } from 'aurelia'
import type { Concert, LaneType } from '../../entities/concert'
import {
	JOURNEY_STATUS_CONFIG_MAP,
	type JourneyStatusConfig,
} from '../../entities/ticket-journey'
import { beamTimelineName } from './beam-name'

/** Detail of the `event-selected` event. */
export interface ConcertSelectedDetail {
	event: Concert
	/** The box of the card that was chosen. */
	card: HTMLElement | null
}

export class ConcertCard {
	@bindable public event!: Concert
	@bindable public lane: LaneType = 'home'

	private readonly element = resolve(INode) as HTMLElement

	/** The card's box, set by `ref`: what a concert sheet grows from. */
	public card: HTMLElement | null = null

	/**
	 * Canonical label/icon/hue for the concert's journey status, if any. A
	 * first-party concert never shows a journey badge: it shows what the fan
	 * bought instead (see {@link isPurchased}).
	 */
	public get journeyConfig(): JourneyStatusConfig | undefined {
		if (this.event.isFirstParty) return undefined
		const status = this.event.journeyStatus
		return status ? JOURNEY_STATUS_CONFIG_MAP[status] : undefined
	}

	/** True when the fan holds an Issued ticket for this first-party concert. */
	public get isPurchased(): boolean {
		return this.event.isFirstParty && (this.event.purchasedTicketCount ?? 0) > 0
	}

	public get formattedDate(): string {
		return this.event.date.toLocaleDateString('ja-JP', {
			month: 'short',
			day: 'numeric',
		})
	}

	/**
	 * The card is a `div` with the button role, so the browser does not turn a
	 * key into a click: Space and Enter open it, as they do a native button
	 * (a held Enter opens it once).
	 */
	public handleKeydown(event: KeyboardEvent): void {
		if (event.key === ' ' || (event.key === 'Enter' && !event.repeat)) {
			this.onClick()
			event.preventDefault()
		}
	}

	/** When true, tap/click does not fire event-selected (preview mode). */
	@bindable public readonly = false

	public onClick(): void {
		if (this.readonly) return
		this.element.dispatchEvent(
			new CustomEvent<ConcertSelectedDetail>('event-selected', {
				detail: { event: this.event, card: this.card },
				bubbles: true,
			}),
		)
	}

	/**
	 * The view-timeline name this card's beam follows. Bound one-time: it is
	 * derived from the concert id alone, and a card view never changes concert
	 * (the lane repeat is keyed by id). The card itself never declares the
	 * timeline — the highway's stylesheet does, and only while beams are on.
	 */
	public get beamName(): string {
		return beamTimelineName(this.event.id)
	}

	/**
	 * When true, the venue/location label renders for ALL lanes including HOME.
	 * In the default My Timetable view HOME-lane cards suppress the label (the
	 * lane already implies the user's home area); the Concerts view sets this
	 * so every card shows where the concert is.
	 */
	@bindable public showVenueAlways = false

	/** Whether to render the location label for this card's lane. */
	public get showLocation(): boolean {
		return this.showVenueAlways || this.lane !== 'home'
	}

	/**
	 * What the location line shows. In the Concerts view (showVenueAlways) the
	 * venue name is the useful signal — the user already chose the area, so the
	 * prefecture is redundant; fall back to the prefecture label only when the
	 * venue name is absent. My Timetable keeps the prefecture label (locationLabel).
	 */
	public get displayedLocation(): string {
		if (this.showVenueAlways) {
			return this.event.venueName || this.event.locationLabel
		}
		return this.event.locationLabel
	}
}

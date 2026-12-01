import { bindable, INode, resolve } from 'aurelia'

/**
 * When and where an Event takes place: the date with the open and start
 * times (and, when `calendarUrl` is set, an add-to-calendar link), then the
 * venue, its prefecture and a link to the venue on Google Maps. Every value
 * comes formatted from the surface that shows it (the concert page, the
 * concert sheet, the tickets screen).
 */
export class ConcertDetails {
	/** Calendar date as `YYYY-MM-DD`, for the `<time>` element. */
	@bindable public dateKey = ''
	@bindable public dateLabel = ''
	@bindable public openTimeLabel = ''
	@bindable public startTimeLabel = ''
	/** The Venue zone's name with the viewer's times, or '' when none is shown. */
	@bindable public zoneLabel = ''
	@bindable public venueName = ''
	@bindable public prefecture = ''
	@bindable public mapsUrl = ''
	/** The add-to-calendar link; '' shows none. */
	@bindable public calendarUrl = ''

	private readonly element = resolve(INode) as HTMLElement

	/** Tells the surface the fan opened the calendar link (the link itself navigates). */
	public onCalendarOpened(): void {
		this.element.dispatchEvent(
			new CustomEvent('calendar-opened', { bubbles: true }),
		)
	}
}

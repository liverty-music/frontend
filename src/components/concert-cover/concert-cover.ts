import { bindable } from 'aurelia'

/**
 * The cover of a concert page: the event's image at 16:9, or the brand
 * placeholder when it has none or the image cannot be loaded. Decorative; the
 * title names the event.
 */
export class ConcertCover {
	/** The cover image's URL; empty shows the placeholder. */
	@bindable public url = ''

	/** The image could not be loaded, so the page shows its layout without it. */
	public failed = false

	protected urlChanged(): void {
		this.failed = false
	}
}

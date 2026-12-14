import { bindable, INode, resolve } from 'aurelia'

/**
 * The artist's image across the top of the event detail sheet, fading into
 * the sheet's surface. Placed on the sheet's hero `<div>` with `as-element`.
 *
 * The host is the image's box: it has its final size and holds the shared
 * skeleton (also while `src` is empty), and the image arrives over it as
 * `image-arrive` says. When the image cannot be loaded the host is hidden
 * (`data-state="failed"`) and tells the sheet with `hero-failed`, so the sheet
 * reads as it does for an artist without a background image.
 */
export class ConcertSheetHero {
	/** The narrowest image, for a browser that ignores `srcset`. */
	@bindable public src = ''

	/** Every image with its width (`url 640w, url 960w`); the browser picks one for the screen. */
	@bindable public srcset = ''

	private readonly host = resolve(INode) as HTMLElement

	public binding(): void {
		this.show()
	}

	protected srcChanged(): void {
		this.show()
	}

	protected srcsetChanged(): void {
		this.show()
	}

	public onImageFailed(): void {
		this.host.classList.remove('skeleton')
		this.host.dataset.state = 'failed'
		this.host.dispatchEvent(new CustomEvent('hero-failed'))
	}

	/** A new image starts over: the box shows again, with its skeleton. */
	private show(): void {
		delete this.host.dataset.state
		this.host.classList.add('skeleton')
	}
}

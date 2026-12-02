import { bindable, ILogger, INode, resolve } from 'aurelia'

type HeroState = 'loading' | 'loaded' | 'failed'

/**
 * The artist's image across the top of the event detail sheet, fading into
 * the sheet's surface. Placed on the sheet's hero `<div>` with `as-element`.
 *
 * The host shows one of three states in `data-state`: `loading` (the shared
 * skeleton, also while `src` is empty), `loaded` (the image has been decoded
 * and fades in) and `failed` (the hero is hidden and tells the sheet with `hero-failed`, so the sheet reads as it
 * does for an artist without a background image).
 */
export class ConcertSheetHero {
	/** The narrowest image, for a browser that ignores `srcset`. */
	@bindable public src = ''

	/** Every image with its width (`url 640w, url 960w`); the browser picks one for the screen. */
	@bindable public srcset = ''

	/** The image is decoded, so it fades in over the hero's box. */
	public loaded = false

	private readonly host = resolve(INode) as HTMLElement
	private readonly logger = resolve(ILogger).scopeTo('ConcertSheetHero')

	/** Counts address changes, so a decode that finishes late is ignored. */
	private generation = 0

	public binding(): void {
		this.setState('loading')
	}

	protected srcChanged(): void {
		this.restart()
	}

	protected srcsetChanged(): void {
		this.restart()
	}

	private restart(): void {
		this.generation++
		this.setState('loading')
	}

	/** Fades the image in once the browser has decoded it, so the fade is not swallowed by the decode. */
	public async onLoad(event: Event): Promise<void> {
		const generation = this.generation
		const image = event.target as HTMLImageElement
		try {
			await image.decode()
		} catch {
			// The image is already here; the decode failing only means it paints late.
		}
		if (generation === this.generation) this.setState('loaded')
	}

	public onError(): void {
		this.logger.warn('The hero image could not be loaded', { src: this.src })
		this.setState('failed')
		this.host.dispatchEvent(new CustomEvent('hero-failed'))
	}

	private setState(state: HeroState): void {
		this.loaded = state === 'loaded'
		this.host.dataset.state = state
		this.host.classList.toggle('skeleton', state === 'loading')
	}
}

import { customAttribute, ILogger, INode, resolve } from 'aurelia'

type ImageState = 'loading' | 'loaded' | 'failed'

/**
 * How an image loaded from the network arrives (ui-primitives "An image loaded
 * from the network arrives once decoded"), on the `<img image-arrive>` itself:
 * `data-state` is `loading` until the image has been decoded, `loaded` then
 * (the utility in `utilities.css` fades it in) and `failed` when it cannot be
 * loaded, which also dispatches `image-failed` so the host can take the
 * image's box away. A new address starts over, and a decode of the previous
 * one that finishes late is dropped. The box, not the image, holds the
 * skeleton.
 */
@customAttribute('image-arrive')
export class ImageArriveCustomAttribute {
	private readonly image = resolve(INode) as HTMLImageElement
	private readonly logger = resolve(ILogger).scopeTo('ImageArrive')

	/** Counts addresses, so a late decode of an earlier one is ignored. */
	private generation = 0
	private readonly addressObserver = new MutationObserver(() => this.restart())
	private readonly onLoad = () => void this.arrive()
	private readonly onError = () => this.fail()

	public binding(): void {
		this.setState('loading')
		this.image.addEventListener('load', this.onLoad)
		this.image.addEventListener('error', this.onError)
		this.addressObserver.observe(this.image, {
			attributeFilter: ['src', 'srcset'],
		})
	}

	public attached(): void {
		// An image the browser already had may have loaded before we listened.
		if (this.image.complete && this.image.naturalWidth > 0) void this.arrive()
	}

	public detaching(): void {
		this.generation++
		this.addressObserver.disconnect()
		this.image.removeEventListener('load', this.onLoad)
		this.image.removeEventListener('error', this.onError)
	}

	private restart(): void {
		this.generation++
		this.setState('loading')
	}

	/** Shown once decoded, so the fade is not swallowed by the decode. */
	private async arrive(): Promise<void> {
		const generation = this.generation
		try {
			await this.image.decode()
		} catch {
			// The image is already here; a failed decode only means it paints late.
		}
		if (generation === this.generation) this.setState('loaded')
	}

	private fail(): void {
		this.generation++
		this.logger.warn('An image could not be loaded', { src: this.image.src })
		this.setState('failed')
		this.image.dispatchEvent(new CustomEvent('image-failed'))
	}

	private setState(state: ImageState): void {
		this.image.dataset.state = state
	}
}

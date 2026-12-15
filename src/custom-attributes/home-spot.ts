import { bindable, customAttribute, INode, resolve } from 'aurelia'
import { IHomeAreaPromptService } from '../services/home-area-prompt-service'

/**
 * Marks what the home area gives a meaning to, which the home-area prompt
 * leaves lit: `home-spot.bind="true"`. The element becomes the prompt's anchor,
 * `--home-spot`, and carries `data-home-spot`.
 */
@customAttribute('home-spot')
export class HomeSpotCustomAttribute {
	@bindable public value = false

	private readonly element = resolve(INode) as HTMLElement
	private readonly prompt = resolve(IHomeAreaPromptService)
	private isAttached = false

	public attached(): void {
		this.isAttached = true
		this.sync()
	}

	public valueChanged(): void {
		if (this.isAttached) this.sync()
	}

	public detaching(): void {
		this.isAttached = false
		this.remove()
	}

	private sync(): void {
		if (!this.value) {
			this.remove()
			return
		}
		this.element.setAttribute('data-home-spot', '')
		this.element.style.setProperty('anchor-name', '--home-spot')
		this.prompt.addSpot(this.element)
	}

	private remove(): void {
		if (this.element.hasAttribute('data-home-spot')) {
			this.element.removeAttribute('data-home-spot')
			this.element.style.removeProperty('anchor-name')
		}
		this.prompt.removeSpot(this.element)
	}
}

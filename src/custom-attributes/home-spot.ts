import { bindable, customAttribute, INode, resolve } from 'aurelia'
import {
	type HomeSpotKind,
	IHomeAreaPromptService,
} from '../services/home-area-prompt-service'

/**
 * Marks the spot whose meaning the home area sets, which the home-area prompt
 * leaves clear and places itself beside: `home-spot="column"`. An empty value
 * marks nothing. The element becomes the prompt's anchor, `--home-spot`, and
 * carries `data-home-spot` with its shape.
 */
@customAttribute('home-spot')
export class HomeSpotCustomAttribute {
	@bindable public value: HomeSpotKind | '' = ''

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
		if (this.value === '') {
			this.remove()
			return
		}
		this.element.setAttribute('data-home-spot', this.value)
		this.element.style.setProperty('anchor-name', '--home-spot')
		this.prompt.addSpot({ element: this.element, kind: this.value })
	}

	private remove(): void {
		if (this.element.hasAttribute('data-home-spot')) {
			this.element.removeAttribute('data-home-spot')
			this.element.style.removeProperty('anchor-name')
		}
		this.prompt.removeSpot(this.element)
	}
}

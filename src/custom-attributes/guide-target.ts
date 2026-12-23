import { bindable, customAttribute, INode, resolve, watch } from 'aurelia'

import { type GuideMoment, IGuideService } from '../services/guide-service'

/**
 * Marks the control a guide moment points at: `guide-target="discovery.swap"`.
 * While that moment is current the element carries `data-guide-active` and is
 * the anchor the tutorial lights. The attribute registers the element with
 * {@link IGuideService} so a tap on it is not taken as a tap elsewhere; the
 * target's own handler reports the use.
 *
 * When the moment ends the element keeps `data-guide-anchor`, so the fading
 * tutorial stays on it; the next target to light up takes the anchor away.
 */
@customAttribute('guide-target')
export class GuideTargetCustomAttribute {
	@bindable public value: GuideMoment | '' = ''
	private readonly element = resolve(INode) as HTMLElement
	private readonly guide = resolve(IGuideService)

	public attached(): void {
		this.sync(this.isActive)
	}

	public detaching(): void {
		this.element.removeAttribute('data-guide-active')
		this.element.removeAttribute('data-guide-anchor')
	}

	public get isActive(): boolean {
		return this.value !== '' && this.guide.current === this.value
	}

	@watch((vm: GuideTargetCustomAttribute) => vm.isActive)
	public activeChanged(active: boolean): void {
		this.sync(active)
	}

	private sync(active: boolean): void {
		if (active && this.value !== '') {
			// One anchor at a time: of two, the later in the document would win.
			for (const old of document.querySelectorAll('[data-guide-anchor]')) {
				old.removeAttribute('data-guide-anchor')
			}
			this.element.setAttribute('data-guide-anchor', '')
			this.element.setAttribute('data-guide-active', '')
			this.guide.setTarget(this.value, this.element)
		} else {
			this.element.removeAttribute('data-guide-active')
		}
	}
}

import { bindable } from 'aurelia'

import { animationsFinished } from '../../lib/dom/animations-finished'

/**
 * The tutorial over a screen: the target stays lit, the rest dims, and the
 * words stand on the LED wall in the half of the screen the target is not in;
 * above a target that fills the screen, so no part of the wall lies over it.
 * A manual popover, so it is above the page, a sheet and the action menu
 * without a z-index. Only the wall takes taps: a tap on the dimmed area reaches
 * the page.
 */
export class TutorialScreen {
	/** Shown while there is text; hiding keeps the words for the fade out. */
	@bindable public text = ''
	@bindable public textId = ''
	/** The `anchor-name` of the lit element. */
	@bindable public anchor = ''
	/** The lit element, which decides where the wall stands. */
	@bindable public target: Element | null = null
	/** `inside` for a target that fills the screen: the wall hangs above it. */
	@bindable public variant: 'around' | 'inside' = 'around'

	public popoverEl?: HTMLElement
	public shownText = ''
	public place: 'start' | 'end' | 'above' = 'end'
	/** Room under the wall, in px, for `above`: the wall ends at the target's top. */
	public clearance = 0
	private generation = 0
	private isAttached = false

	/** The wall follows the screen's height: a turned phone, an open keyboard. */
	private readonly onResize = (): void => this.placeWall()

	public attached(): void {
		this.isAttached = true
		window.addEventListener('resize', this.onResize)
		this.placeWall()
		this.render()
	}

	public detaching(): void | Promise<void> {
		this.isAttached = false
		window.removeEventListener('resize', this.onResize)
		return this.hide()
	}

	public textChanged(): void {
		if (this.isAttached) this.render()
	}

	public targetChanged(): void {
		this.placeWall()
	}

	public variantChanged(): void {
		this.placeWall()
	}

	private render(): void {
		if (!this.text) {
			void this.hide()
			return
		}
		const generation = ++this.generation
		this.placeWall()
		const el = this.popoverEl
		if (el) {
			el.inert = false
			// Shown again so it enters the top layer above what opened since.
			if (el.matches?.(':popover-open')) el.hidePopover?.()
			el.showPopover?.()
		}
		// Set once the popover is open, so a status is announced.
		if (this.shownText === this.text) {
			// The same words shown again while they fade out: the rig keeps
			// them, so it is taken out for one task and put back to say them
			// from the start.
			this.shownText = ''
			setTimeout(() => {
				if (generation === this.generation) this.shownText = this.text
			})
			return
		}
		this.shownText = this.text
	}

	private hide(): Promise<void> {
		const generation = ++this.generation
		const el = this.popoverEl
		if (!el) return Promise.resolve()
		// It takes no tap while it fades out.
		el.inert = true
		if (el.matches?.(':popover-open')) el.hidePopover?.()
		return animationsFinished(el).then(() => {
			if (generation === this.generation) this.shownText = ''
		})
	}

	private placeWall(): void {
		const rect = this.target?.getBoundingClientRect()
		if (this.variant === 'inside') {
			// A target that fills the screen leaves no half free: the wall ends
			// where the target begins and runs off the top if it is taller than
			// the room above, never over the target.
			this.place = 'above'
			this.clearance = rect ? Math.max(0, window.innerHeight - rect.top) : 0
			return
		}
		const isLow = !!rect && rect.top + rect.height / 2 > window.innerHeight / 2
		this.place = isLow ? 'start' : 'end'
	}
}

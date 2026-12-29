import { bindable, customAttribute, INode, resolve } from 'aurelia'

/**
 * Bridges JS→CSS for laser beam presentation.
 *
 * Sets --artist-hue (which gives the beam its artist's colours), --beam-left, --beam-right, and the `animation-timeline` that
 * binds this beam to its anchor concert's view timeline. The timeline name is
 * data-driven (one per matched concert), so it cannot be written in the
 * stylesheet — and templates do not carry `style`, which is what this attribute
 * exists for.
 *
 * Usage: <div beam-vars="hue.bind: b.hue; left.bind: b.left; right.bind: b.right; timeline.bind: b.timeline">
 */
@customAttribute('beam-vars')
export class BeamVarsCustomAttribute {
	@bindable() public hue: number | '' = ''
	@bindable() public left = ''
	@bindable() public right = ''
	/** Name of the anchor card's view timeline, which this beam follows. */
	@bindable() public timeline: string | null = null

	private readonly element: HTMLElement = resolve(INode) as HTMLElement

	public bound(): void {
		this.apply()
	}

	public hueChanged(): void {
		this.apply()
	}

	public leftChanged(): void {
		this.apply()
	}

	public rightChanged(): void {
		this.apply()
	}

	public timelineChanged(): void {
		this.apply()
	}

	public detaching(): void {
		this.element.style.removeProperty('--artist-hue')
		this.element.style.removeProperty('--beam-left')
		this.element.style.removeProperty('--beam-right')
		this.element.style.removeProperty('animation-timeline')
	}

	private apply(): void {
		const el = this.element
		// Hue 0 is a hue: only a beam with no hue at all has none set.
		if (this.hue !== '') el.style.setProperty('--artist-hue', String(this.hue))
		el.style.setProperty('--beam-left', this.left || '34%')
		el.style.setProperty('--beam-right', this.right || '66%')
		// Without a timeline the beam stays collapsed, which is the intended
		// degradation where scroll-driven animations are unavailable.
		if (this.timeline === null) {
			el.style.removeProperty('animation-timeline')
		} else {
			el.style.setProperty('animation-timeline', this.timeline)
		}
	}
}

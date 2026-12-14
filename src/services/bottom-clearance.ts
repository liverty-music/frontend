import { DI } from 'aurelia'

export const IBottomClearance = DI.createInterface<IBottomClearance>(
	'IBottomClearance',
	(x) => x.singleton(BottomClearance),
)

export interface IBottomClearance extends BottomClearance {}

/** The distance the snack bar and the guide line keep from the window's bottom. */
export const CLEARANCE_PROPERTY = '--bottom-floating-clearance'

/**
 * Publishes on the root element, as `--bottom-floating-clearance`, the distance
 * from the window's bottom edge to the highest top edge among the controls that
 * carry the `floating-control` attribute (the shell's dock, the swap tiles).
 * The property is removed while none of them takes room on screen, and the
 * readers then fall back to the navigation bar.
 *
 * The distance is measured, so a control says nothing about the navigation bar,
 * the safe area or whatever else stands under it. A control can move without
 * changing size (the route area around it shrinks), so its ancestors are
 * observed with it; a change of the window or of the safe area is a `resize`.
 */
export class BottomClearance {
	private readonly elements = new Set<Element>()
	private readonly observer = new ResizeObserver(() => this.publish())
	private readonly onResize = () => this.publish()

	public add(element: Element): void {
		if (this.elements.size === 0) {
			window.addEventListener('resize', this.onResize)
		}
		this.elements.add(element)
		this.observe(element)
	}

	public remove(element: Element): void {
		this.elements.delete(element)
		// Ancestors are shared, so the ones still needed are observed anew.
		this.observer.disconnect()
		for (const other of this.elements) this.observe(other)
		if (this.elements.size === 0) {
			window.removeEventListener('resize', this.onResize)
		}
		this.publish()
	}

	/** The observer reports each new target once, after layout. */
	private observe(element: Element): void {
		for (let node: Element | null = element; node; node = node.parentElement) {
			// The border box: padding alone can move a control.
			this.observer.observe(node, { box: 'border-box' })
		}
	}

	private publish(): void {
		let top = Number.POSITIVE_INFINITY
		for (const element of this.elements) {
			const box = element.getBoundingClientRect()
			// An empty dock and a hidden tile take no room.
			if (box.height > 0) top = Math.min(top, box.top)
		}
		const root = document.documentElement.style
		if (Number.isFinite(top)) {
			root.setProperty(CLEARANCE_PROPERTY, `${window.innerHeight - top}px`)
		} else {
			root.removeProperty(CLEARANCE_PROPERTY)
		}
	}
}

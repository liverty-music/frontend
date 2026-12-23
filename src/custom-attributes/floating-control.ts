import { customAttribute, INode, resolve } from 'aurelia'

import { IBottomClearance } from '../services/bottom-clearance'

/**
 * Marks a control that stands over the bottom of the screen (the shell's dock,
 * a swap tile), so snack bars and the guide line sit above it
 * ({@link IBottomClearance}).
 */
@customAttribute('floating-control')
export class FloatingControlCustomAttribute {
	private readonly element = resolve(INode) as HTMLElement
	private readonly clearance = resolve(IBottomClearance)

	public attached(): void {
		this.clearance.add(this.element)
	}

	public detaching(): void {
		this.clearance.remove(this.element)
	}
}

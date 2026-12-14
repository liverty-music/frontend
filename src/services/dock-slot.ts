import { DI, observable } from 'aurelia'

export const IDockSlot = DI.createInterface<IDockSlot>('IDockSlot', (x) =>
	x.singleton(DockSlot),
)

export interface IDockSlot extends DockSlot {}

/**
 * The shell's bottom dock: the grid row between the route area and the
 * navigation bar, where a route docks a control (My Artists' Done bar) through
 * `portal`. The route area ends above the row by layout, so no route computes
 * the control's offset. The shell sets `element` while it is on screen, and
 * back to null when it goes; a route renders its control only while there is
 * one, because a portal that finds no target falls back to `<body>`.
 */
export class DockSlot {
	@observable public element: HTMLElement | null = null
}

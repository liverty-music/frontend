import { DI, observable } from 'aurelia'

export const IPageHeaderSlot = DI.createInterface<IPageHeaderSlot>(
	'IPageHeaderSlot',
	(x) => x.singleton(PageHeaderSlot),
)

export interface IPageHeaderSlot extends PageHeaderSlot {}

/**
 * The place at the trailing end of the shell's page header where a route may
 * put something of its own, before the notification bell (Discovery's
 * onboarding progress, through `portal`). The shell sets `element` while the
 * header is on screen, and back to null when it goes.
 *
 * Published rather than found by a selector: the header renders only once
 * the route's title is known (while the route loads, see `ShellRouteHook`)
 * and not at all on a route without chrome, and a portal that finds no
 * target falls back to `<body>`.
 */
export class PageHeaderSlot {
	@observable public element: HTMLElement | null = null
}

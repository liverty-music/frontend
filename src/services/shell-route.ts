import { DI, observable } from 'aurelia'

import type { ShellRouteData } from '../app-shell'

export const IShellRoute = DI.createInterface<IShellRoute>('IShellRoute', (x) =>
	x.singleton(ShellRoute),
)

export interface IShellRoute extends ShellRoute {}

/**
 * The route data the shell's chrome follows (header title, whether the
 * header and the navigation bar show). Set by `ShellRouteHook` while the next
 * route loads, before its page attaches, so the page lays out with the chrome
 * it will have: a page that measures itself when it attaches (Discovery's
 * bubble field) would otherwise be laid out once without the header and nav
 * bar and squeezed when they appear at navigation-end.
 */
export class ShellRoute {
	/**
	 * Until the first route loads, whether the screen of the opened address shows
	 * the chrome. Null when the first screen could not be opened; the shell then
	 * shows its chrome.
	 */
	@observable public data: ShellRouteData | null = null
}

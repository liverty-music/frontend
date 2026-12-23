import type { IRouteViewModel, Params, RouteNode } from '@aurelia/router'
import { type ILifecycleHooks, lifecycleHooks, resolve } from 'aurelia'

import { IBrowserHandoffService } from '../services/browser-handoff-service'

/**
 * Stops every screen from loading in an app's in-app browser, where the shell
 * shows the entrance screen instead. Not loading the page keeps it from
 * flashing, sending events or opening sheets underneath, and leaves the address
 * bar as the visitor arrived, which is what the app's own "Open in browser"
 * opens. A route with `data.inAppBrowser` loads anyway.
 */
@lifecycleHooks()
export class BrowserHandoffHook implements ILifecycleHooks<
	IRouteViewModel,
	'canLoad'
> {
	private readonly handoff = resolve(IBrowserHandoffService)

	canLoad(_vm: IRouteViewModel, _params: Params, next: RouteNode): boolean {
		if (next.data?.inAppBrowser === true) {
			this.handoff.letThrough()
			return true
		}
		return !this.handoff.blocks()
	}
}

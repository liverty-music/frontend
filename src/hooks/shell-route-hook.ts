import type { IRouteViewModel, Params, RouteNode } from '@aurelia/router'
import {
	type ILifecycleHooks,
	lifecycleHooks,
	queueTask,
	resolve,
} from 'aurelia'

import type { ShellRouteData } from '../app-shell'
import { IShellRoute } from '../services/shell-route'

/**
 * Hands the shell the data of the route about to be shown, in `loading`: the
 * guards (`canLoad`) have all passed, and the page has not attached yet.
 * The shell's header and navigation bar then change before the page lays
 * out, not after it at navigation-end. Every routed component is a child of
 * the shell's one viewport, so `next` is always the screen's route.
 */
@lifecycleHooks()
export class ShellRouteHook implements ILifecycleHooks<
	IRouteViewModel,
	'loading'
> {
	private readonly shellRoute = resolve(IShellRoute)

	loading(
		_vm: IRouteViewModel,
		_params: Params,
		next: RouteNode,
	): Promise<void> {
		this.shellRoute.data = (next.data ?? {}) as ShellRouteData
		// The shell's bindings apply the change in Aurelia's task queue, not
		// at once; a task queued after them runs once they have, and the
		// router attaches the page only after `loading` resolves.
		return new Promise((done) => queueTask(done))
	}
}

import type { IRouteViewModel, Params, RouteNode } from '@aurelia/router'
import { type ILifecycleHooks, lifecycleHooks, resolve } from 'aurelia'
import {
	type HomeAreaSurface,
	IHomeAreaPromptService,
} from '../services/home-area-prompt-service'

/**
 * Asks for the home area on the screens that need it: a route declares
 * `needsHomeArea` in its data, and no screen checks the home itself to ask.
 */
@lifecycleHooks()
export class HomeAreaHook
	implements ILifecycleHooks<IRouteViewModel, 'loading'>
{
	private readonly prompt = resolve(IHomeAreaPromptService)

	public loading(_vm: IRouteViewModel, _params: Params, next: RouteNode): void {
		this.prompt.navigated(
			(next.data?.needsHomeArea as HomeAreaSurface | undefined) ?? null,
		)
	}
}

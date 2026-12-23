import type {
	IRouteViewModel,
	NavigationInstruction,
	Params,
	RouteNode,
} from '@aurelia/router'
import { type ILifecycleHooks, lifecycleHooks, resolve } from 'aurelia'

import type { ShellRouteData } from '../app-shell'
import { IAuthService } from '../services/auth-service'
import { IUserHydration } from '../services/user-hydration-task'

/**
 * Global authentication lifecycle hook. Gates route loads on authentication
 * state ONLY — there is no onboarding step machine and no ordinal gating.
 *
 * Policy:
 *  - Authenticated users bypass all restrictions.
 *  - Public routes (`data.auth === false`) always load.
 *  - Guests (unauthenticated) get free roam across application routes (soft
 *    gate); account-only features are hidden at point of use per
 *    `guest-mode-access`, not blocked by navigation. A guest with no follows who
 *    lands on the timetable sees an in-page empty-state CTA toward discovery
 *    rather than a guard redirect.
 *  - A screen whose route names a `guestAddress` reads account data only, so a
 *    device with no session is sent there.
 */
@lifecycleHooks()
export class AuthHook implements ILifecycleHooks<IRouteViewModel, 'canLoad'> {
	private readonly authService = resolve(IAuthService)
	private readonly userHydration = resolve(IUserHydration)

	async canLoad(
		_vm: IRouteViewModel,
		params: Params,
		next: RouteNode,
		_current: RouteNode | null,
	): Promise<boolean | NavigationInstruction> {
		// Public routes (Welcome, About, auth callback, legal, discovery, etc.)
		// skip the auth-readiness barrier and always load.
		if (next.data?.auth === false) {
			return true
		}

		// Await auth readiness so downstream route VMs observe a resolved auth
		// state. Authenticated users and guests alike get free roam
		// (account-only features are hidden at point of use per guest-mode-access);
		// there is no onboarding-ordinal gating.
		await this.authService.ready
		// `hasStoredSession`, not `isAuthenticated`: an offline start whose token
		// expired is still the fan's own device.
		const { guestAddress } = (next.data ?? {}) as ShellRouteData
		if (guestAddress && !(await this.authService.hasStoredSession())) {
			return guestAddress(params)
		}
		// The first render may not wait for the user's profile (an app opened
		// on Discovery); routes behind auth read it, so they wait here.
		await this.userHydration.ready
		return true
	}
}

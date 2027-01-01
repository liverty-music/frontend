import { I18N } from '@aurelia/i18n'
import { AppTask, DI, IContainer, ILogger } from 'aurelia'

import { normalizeToSupportedLanguage } from '../util/change-locale'
import { IAuthService } from './auth-service'
import { IUserStore } from './user-store'

/**
 * Loads the signed-in fan's User at start. What follows the load (the account's
 * language among it) is `followAccountLoad`, which `ensureLoaded` waits for.
 *
 * Exported separately from the `AppTask` wrapper so unit tests can drive the
 * full hydration flow with stubbed services.
 */
export async function runUserHydration(container: IContainer): Promise<void> {
	const auth = container.get(IAuthService)
	await auth.ready

	if (!auth.isAuthenticated) return

	// Normalized so that an unsupported browser code never reaches Create,
	// whose `preferred_language` rule would reject it.
	const clientLocale = normalizeToSupportedLanguage(
		container.get(I18N).getLocale(),
	)

	try {
		await container.get(IUserStore).ensureLoaded(clientLocale)
	} catch (err) {
		container
			.get(ILogger)
			.scopeTo('UserHydrationTask')
			.warn('Failed to hydrate user profile, continuing without it', {
				error: err,
			})
	}
}

/**
 * Settles once the boot-time user hydration has finished (or failed, or there
 * is no signed-in user). Code that reads `UserStore.current` at start-up or
 * on a route load waits for it, because the first render does not always.
 */
export const IUserHydration = DI.createInterface<IUserHydration>(
	'IUserHydration',
	(x) => x.singleton(UserHydration),
)
export interface IUserHydration extends UserHydration {}
export class UserHydration {
	public ready: Promise<void> = Promise.resolve()
}

/** Whether the document was opened on the Discovery route. */
export function opensOnDiscovery(pathname: string): boolean {
	return pathname === '/discovery' || pathname.startsWith('/discovery/')
}

/**
 * Hydrates the user at boot and returns what the first render waits for:
 * the hydration, except when the app opens on Discovery. The bubbles read
 * nothing of the user, and waiting held them back by a `UserService.Get`
 * round trip; Discovery's Concerts view, which reads the home area, waits
 * for `IUserHydration.ready` itself. Routes that read the user wait for it in
 * the auth hook.
 */
export function startUserHydration(
	container: IContainer,
	pathname: string,
): Promise<void> | undefined {
	const run = runUserHydration(container)
	container.get(IUserHydration).ready = run.then(
		() => undefined,
		() => undefined,
	)
	if (!opensOnDiscovery(pathname)) return run
	run.catch((err: unknown) => {
		container
			.get(ILogger)
			.scopeTo('UserHydrationTask')
			.warn('User hydration failed', { error: err })
	})
	return undefined
}

export const UserHydrationTask = AppTask.activating(
	IContainer,
	(container: IContainer) =>
		startUserHydration(container, window.location.pathname),
)

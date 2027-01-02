import { SessionRejectedError } from '../../shared/services/auth-service'
import { currentInAppLocation } from '../../shared/utils/return-to'
import type { IAuthService } from './auth-service'

/** Where a fan lands whose session is over. */
export function openWelcome(): void {
	window.location.assign('/welcome')
}

/**
 * Renews the session before a screen reads again, when its access token has
 * expired: the read would otherwise take the fan for a guest. Nothing happens
 * for a guest.
 *
 * Rejects when the read is not to be made: the connection cut the renewal off,
 * or the session is over, and then Welcome opens, as it does when a request
 * finds that.
 */
export async function renewStaleSession(auth: IAuthService): Promise<void> {
	if (auth.isAuthenticated) return
	try {
		await auth.renewSession()
	} catch (err) {
		if (
			err instanceof SessionRejectedError &&
			(await auth.prepareForcedReauth(currentInAppLocation()))
		) {
			openWelcome()
		}
		throw err
	}
}

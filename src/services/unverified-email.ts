import type { ILogger } from 'aurelia'

import type { IUserStore } from './user-store'

/**
 * Whether a payment the server refused was refused for an unverified email. The
 * User is read again, since the copy at hand may be old. When it cannot be read,
 * the answer is no and the screen looks for the other reasons of a refusal.
 */
export async function isRefusedForUnverifiedEmail(
	users: IUserStore,
	logger: ILogger,
): Promise<boolean> {
	try {
		const user = await users.refresh()
		return user?.emailVerified === false
	} catch (err) {
		logger.warn('User re-read after a refused payment failed', { error: err })
		return false
	}
}

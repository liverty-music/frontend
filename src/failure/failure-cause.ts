import { Code } from '@connectrpc/connect'

import { isRpcError, rpcErrorCode } from '../adapter/rpc/rpc-error'
import type { AccountLoadErrorKind } from '../services/events/account-load-failed'

/**
 * Why a read or an action failed, as the fan is told it (OpenSpec
 * `components/infrastructure/fan/web/global/error-messages` "The cause of a
 * failure"). The copy of each is `failure.<cause>` in the catalogs.
 */
export type FailureCause = 'offline' | 'tooMany' | 'noAnswer' | 'service'

/** Why the signed-in fan's account cannot be used. */
export type AccountCause = 'accountTaken' | 'accountRemoved'

/**
 * What the browsers say when a request or a module could not be fetched. It is
 * a TypeError, as most bugs are, so only the message tells them apart.
 */
const NOT_FETCHED =
	/failed to fetch|load failed|importing a module script failed|error loading dynamically imported module|networkerror/i

/** A client wraps what `fetch` threw in its own error, as its `cause`. */
function gotNoAnswer(err: unknown): boolean {
	if (!(err instanceof Error)) return false
	if (isRpcError(err)) {
		if (err.code === Code.DeadlineExceeded) return true
		if (err.cause instanceof TypeError) return true
	}
	if (err instanceof TypeError && NOT_FETCHED.test(err.message)) return true
	return gotNoAnswer(err.cause)
}

/**
 * The cause of a failure. `onLine` is only the browser's hint ("inherently
 * unreliable", MDN `Navigator.onLine`): it chooses between two texts, and
 * nothing may depend on it beyond that.
 */
export function failureCause(
	err: unknown,
	onLine: boolean = navigator.onLine,
): FailureCause {
	if (rpcErrorCode(err) === Code.ResourceExhausted) {
		return 'tooMany'
	}
	if (gotNoAnswer(err)) return onLine ? 'noAnswer' : 'offline'
	return 'service'
}

/** The account's own cause, or null when trying again can help. */
export function accountCause(kind: AccountLoadErrorKind): AccountCause | null {
	switch (kind) {
		case 'already_exists':
			return 'accountTaken'
		case 'failed_precondition':
			return 'accountRemoved'
		default:
			return null
	}
}

import { Code, ConnectError, type Interceptor } from '@connectrpc/connect'

import { createAuthInterceptor } from '../../shared/services/auth-interceptor'
import type { IAuthService } from './auth-service'
import { openWelcome } from './renew-stale-session'

/**
 * Authenticates the fan app's requests ({@link createAuthInterceptor}). Its
 * specifics are the guest/onboarding mode (401s without a session propagate for
 * local handling) and the unrecoverable-expiry redirect to the landing page.
 */
export const createFanAuthInterceptor = (auth: IAuthService): Interceptor =>
	createAuthInterceptor(auth, {
		propagateWhenNoUser: true,
		onUnrecoverable: openWelcome,
	})

/** The methods that only read, by the naming rule of the services. */
const READ_METHOD = /^(Get|List|Search)/

const SHORTEST_WAIT_MS = 500
const LONGEST_WAIT_MS = 2000

/**
 * Waits between 0.5 and 2 seconds, a random time each call, so that devices
 * whose calls failed together do not send them again together. Rejects with the
 * reason of `signal` when it aborts first.
 */
const waitBeforeSecondAttempt = (signal: AbortSignal): Promise<void> =>
	new Promise((resolve, reject) => {
		signal.throwIfAborted()
		const onAbort = (): void => {
			clearTimeout(timer)
			reject(signal.reason)
		}
		const timer = setTimeout(
			() => {
				signal.removeEventListener('abort', onAbort)
				resolve()
			},
			SHORTEST_WAIT_MS + Math.random() * (LONGEST_WAIT_MS - SHORTEST_WAIT_MS),
		)
		signal.addEventListener('abort', onAbort, { once: true })
	})

/**
 * Sends a read that failed with Unavailable once more, after a random wait and
 * within the time limit of the call, so an overloaded server receives at most
 * twice its calls. A call that changes something is not sent again: it may have
 * taken effect before it failed. A method with any other name counts as one
 * that changes something.
 */
export const createRetryInterceptor =
	(): Interceptor => (next) => async (req) => {
		try {
			return await next(req)
		} catch (err) {
			const unavailable =
				err instanceof ConnectError && err.code === Code.Unavailable
			if (!unavailable || !READ_METHOD.test(req.method.name)) throw err
			await waitBeforeSecondAttempt(req.signal)
			return next(req)
		}
	}

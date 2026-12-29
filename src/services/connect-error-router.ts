import { Code, ConnectError, type Interceptor } from '@connectrpc/connect'

import { createAuthInterceptor } from '../../shared/services/auth-interceptor'
import { waitBeforeSecondAttempt } from '../lib/second-attempt'
import type { IAuthService } from './auth-service'

/**
 * Authenticates the fan app's requests ({@link createAuthInterceptor}). Its
 * specifics are the guest/onboarding mode (401s without a session propagate for
 * local handling) and the unrecoverable-expiry redirect to the landing page.
 */
export const createFanAuthInterceptor = (auth: IAuthService): Interceptor =>
	createAuthInterceptor(auth, {
		propagateWhenNoUser: true,
		onUnrecoverable: () => {
			window.location.href = '/welcome'
		},
	})

/** The methods that only read, by the naming rule of the services. */
const READ_METHOD = /^(Get|List|Search)/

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

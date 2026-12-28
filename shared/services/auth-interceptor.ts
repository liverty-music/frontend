import { Code, ConnectError, type Interceptor } from '@connectrpc/connect'

import { currentInAppLocation } from '../utils/return-to'
import { untilAborted } from '../utils/until-aborted'
import { type IAuthService, SessionRejectedError } from './auth-service'

/**
 * Per-entry customization for {@link createAuthInterceptor}. How a request gets
 * its token is identical across the fan, admin and organizer entries; only the
 * guest policy and the terminal redirect differ, so those are the only knobs.
 */
export interface AuthInterceptorOptions {
	/**
	 * Propagate `Unauthenticated` WITHOUT refreshing when nobody is signed in.
	 * The fan app sets this because it has a guest/onboarding mode whose 401s are
	 * handled locally (there is no session to recover). Admin and organizer have
	 * no guest state, so they leave it unset and always attempt recovery.
	 */
	propagateWhenNoUser?: boolean
	/**
	 * Terminal action for an unrecoverable expiry (the refresh token itself is
	 * invalid, or the retried request is still `Unauthenticated`). Runs for the
	 * FIRST of N concurrent 401s only — {@link IAuthService.prepareForcedReauth}'s
	 * single-shot latch gates it, so a double `signinRedirect()` cannot race PKCE
	 * state. Typically a full-page redirect (`/welcome`) or `auth.signIn()`.
	 */
	onUnrecoverable: () => void | Promise<void>
}

/**
 * The Connect interceptor that authenticates the requests of every app entry.
 *
 * It asks {@link IAuthService.getAccessToken} for the token of each request, so
 * a token that is about to expire is renewed first and the request waits for
 * the new one. When the provider rejects that renewal the session is over: the
 * request is not sent, and the forced re-auth starts.
 *
 * A server can still refuse a token the device holds for valid (it was revoked,
 * or the clocks differ). On `Unauthenticated` the interceptor renews the token
 * and retries the request ONCE. If the provider rejects the renewal, or the
 * retry is *still* `Unauthenticated`, the forced re-auth starts. A renewal the
 * connection cut off keeps the session, and the request fails as refused.
 *
 * The forced re-auth clears the session gracefully via
 * {@link IAuthService.prepareForcedReauth} (publishes `SignedOut` so
 * user-specific stores self-clear + preserves the return-to location) and runs
 * {@link AuthInterceptorOptions.onUnrecoverable}.
 *
 * Any OTHER error from the retried request is a genuine downstream failure and
 * is propagated unchanged — this deliberately INCLUDES a `DeadlineExceeded` /
 * `Canceled` abort from the shared client-side call deadline (see
 * `frontend-network-timeouts`). Such an abort is a timeout, not an auth failure:
 * the just-refreshed token is presumed valid, so surfacing the timeout is
 * correct, and forcing a sign-out on it would wrongly eject a user with a
 * healthy session on a slow network.
 *
 * A caller whose request is aborted gets its answer at once. The renewal, and
 * the forced re-auth if it comes to that, still run to their end: no other
 * request may be there to notice that the session is over.
 */
export const createAuthInterceptor = (
	auth: IAuthService,
	options: AuthInterceptorOptions,
): Interceptor => {
	/**
	 * Clear the session the same way a voluntary sign-out does and hand off to
	 * the entry-specific terminal action. The single-shot latch ensures only the
	 * first of N concurrent requests runs it.
	 */
	const forceReauth = async (): Promise<void> => {
		if (!(await auth.prepareForcedReauth(currentInAppLocation()))) return
		try {
			await options.onUnrecoverable()
		} catch {
			// The terminal hand-off failed to navigate away (e.g. signinRedirect()
			// rejected, or a CSP blocked the redirect). Release the latch so a later
			// request can retry the hand-off rather than leaving the app
			// signed-out-but-mounted forever.
			auth.releaseForcedReauthLatch()
		}
	}

	const authenticate =
		(next: Parameters<Interceptor>[0]): ReturnType<Interceptor> =>
		async (req) => {
			const atBoot = auth.restoring
			let token: string | null = null
			try {
				token = await auth.getAccessToken()
				if (token !== null) req.header.set('Authorization', `Bearer ${token}`)
			} catch (err) {
				if (!(err instanceof SessionRejectedError)) throw err
				// A session rejected while the app restores it at boot leaves a guest,
				// whose request goes out without a token.
				if (!atBoot || !options.propagateWhenNoUser) {
					await forceReauth()
					throw new ConnectError(err.message, Code.Unauthenticated)
				}
			}

			try {
				return await next(req)
			} catch (err) {
				if (!(err instanceof ConnectError)) throw err
				if (err.code !== Code.Unauthenticated) throw err

				// Guest/onboarding caller has no session to recover — propagate. A
				// token was sent for a stored session, also when the user could not be
				// restored from it (an offline start); the user alone is left when
				// another tab signed out.
				const signedIn = token !== null || auth.user !== null
				if (options.propagateWhenNoUser && !signedIn) throw err

				const user = await auth.renewSession().catch((failure: unknown) => {
					if (failure instanceof SessionRejectedError) return null
					throw err
				})
				if (user?.access_token) {
					req.header.set('Authorization', `Bearer ${user.access_token}`)
					try {
						return await next(req)
					} catch (retryErr) {
						// Only a retried-still-`Unauthenticated` (e.g. clock skew, immediate
						// re-expiry) falls through to the forced re-auth.
						if (
							!(retryErr instanceof ConnectError) ||
							retryErr.code !== Code.Unauthenticated
						) {
							throw retryErr
						}
					}
				}

				await forceReauth()
				throw err
			}
		}

	return (next) => (req) => untilAborted(authenticate(next)(req), req.signal)
}

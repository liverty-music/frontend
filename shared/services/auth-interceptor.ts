import { Code, ConnectError, type Interceptor } from '@connectrpc/connect'

import { currentInAppLocation } from '../utils/return-to'
import { untilAborted } from '../utils/until-aborted'
import type { IAuthService } from './auth-service'

/**
 * Per-entry customization for {@link createAuthInterceptor}. How a request gets
 * its token is identical across the fan, admin and organizer entries; only the
 * guest policy and the terminal redirect differ, so those are the only knobs.
 */
export interface AuthInterceptorOptions {
	/**
	 * Propagate `Unauthenticated` WITHOUT refreshing when nobody was signed in
	 * when the request started. The fan app sets this because it has a
	 * guest/onboarding mode whose 401s are handled locally (there is no session
	 * to recover). Admin and organizer have no guest state, so they leave it
	 * unset and always attempt recovery.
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
 * the new one, within its own deadline.
 *
 * A server can still refuse a token the device holds for valid (it was revoked,
 * or the clocks differ). On `Unauthenticated` the interceptor renews the token,
 * retries the request ONCE and — if the renewal yields no usable token, or the
 * retry is *still* `Unauthenticated` — clears the session gracefully via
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
 * healthy session on a slow network. A truly dead session re-enters this path
 * (and recovers gracefully) on the next RPC, resume, or boot restore.
 */
export const createAuthInterceptor = (
	auth: IAuthService,
	options: AuthInterceptorOptions,
): Interceptor => {
	return (next) => async (req) => {
		// Whether this request belongs to a session. The user alone does not tell:
		// it is not set yet while the app restores the session at boot, and a
		// renewal the provider refuses clears it, although that request must still
		// end in the forced re-auth.
		const token = await untilAborted(auth.getAccessToken(), req.signal)
		const signedIn = token !== null || auth.user !== null
		if (token !== null) req.header.set('Authorization', `Bearer ${token}`)
		try {
			return await next(req)
		} catch (err) {
			if (!(err instanceof ConnectError)) throw err
			if (err.code !== Code.Unauthenticated) throw err

			// Guest/onboarding caller has no session to recover — propagate.
			if (options.propagateWhenNoUser && !signedIn) throw err

			// Single-flight refresh shared with boot restore, resume, and any
			// concurrent 401s. Retry the original request ONCE with the new token.
			const user = await untilAborted(auth.ensureFreshToken(), req.signal)
			if (user?.access_token) {
				req.header.set('Authorization', `Bearer ${user.access_token}`)
				try {
					return await next(req)
				} catch (retryErr) {
					// Only a retried-still-`Unauthenticated` (e.g. clock skew, immediate
					// re-expiry) falls through to the unrecoverable path rather than
					// looping; see above for every other error.
					if (
						!(retryErr instanceof ConnectError) ||
						retryErr.code !== Code.Unauthenticated
					) {
						throw retryErr
					}
				}
			}

			// Unrecoverable (refresh token expired/invalid, or the retry still
			// returned Unauthenticated): clear the session the same way a voluntary
			// sign-out does (publish SignedOut so stores self-clear), preserve
			// return-to, and hand off to the entry-specific terminal action. The
			// single-shot latch ensures only the first of N concurrent 401s runs it.
			if (await auth.prepareForcedReauth(currentInAppLocation())) {
				try {
					await options.onUnrecoverable()
				} catch {
					// The terminal hand-off failed to navigate away (e.g.
					// signinRedirect() rejected, or a CSP blocked the redirect). Release
					// the latch so a later 401 can retry the hand-off rather than leaving
					// the app signed-out-but-mounted forever, and fall through to rethrow
					// the ORIGINAL Unauthenticated error (not the hand-off failure) so
					// the in-flight caller's error handling stays consistent.
					auth.releaseForcedReauthLatch()
				}
			}
			throw err
		}
	}
}

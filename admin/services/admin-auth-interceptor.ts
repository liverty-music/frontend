import type { Interceptor } from '@connectrpc/connect'

import { createAuthInterceptor } from '../../shared/services/auth-interceptor'
import type { IAuthService } from '../../shared/services/auth-service'

/**
 * Authenticates the admin console's requests ({@link createAuthInterceptor}).
 * The admin specific is its
 * unrecoverable-expiry action — restart the OIDC flow via `auth.signIn()`
 * (matching `AdminAuthHook`) instead of the consumer's `/welcome` redirect.
 * Admin has no guest mode, so an authenticated-only 401 always attempts
 * recovery.
 */
export const createAdminAuthInterceptor = (auth: IAuthService): Interceptor =>
	createAuthInterceptor(auth, {
		onUnrecoverable: () => auth.signIn(),
	})

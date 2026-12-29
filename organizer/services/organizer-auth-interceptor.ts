import type { Interceptor } from '@connectrpc/connect'

import { createAuthInterceptor } from '../../shared/services/auth-interceptor'
import type { IAuthService } from '../../shared/services/auth-service'
import type { IConsoleLanguage } from '../i18n/console-language'

/**
 * Authenticates the organizer console's requests
 * ({@link createAuthInterceptor}). The organizer specific is its
 * unrecoverable-expiry action — restart the OIDC flow via `auth.signIn()`
 * (matching `OrganizerAuthHook`), with the hosted login in the language the
 * console shows at that moment. Organizer has no guest mode, so an
 * authenticated-only 401 always attempts recovery.
 */
export const createOrganizerAuthInterceptor = (
	auth: IAuthService,
	language: Pick<IConsoleLanguage, 'current'>,
): Interceptor =>
	createAuthInterceptor(auth, {
		onUnrecoverable: () => auth.signIn({ uiLocales: language.current }),
	})

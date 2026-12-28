import type { Interceptor } from '@connectrpc/connect'
import { createConnectTransport } from '@connectrpc/connect-web'
import type { ILogger } from 'aurelia'

import type { AppConfig } from '../../shared/config/app-config'
import type { IAuthService } from '../../shared/services/auth-service'
import type { IConsoleLanguage } from '../i18n/console-language'
import { createOrganizerAuthInterceptor } from './organizer-auth-interceptor'

/** Logs each Connect-RPC request/response with its wall-clock duration. */
const createLoggingInterceptor =
	(logger: ILogger): Interceptor =>
	(next) =>
	async (req) => {
		const method = `${req.service.typeName}/${req.method.name}`
		const start = performance.now()
		logger.debug('RPC request', method)
		try {
			const response = await next(req)
			const durationMs = Math.round(performance.now() - start)
			logger.debug('RPC response', method, `${durationMs}ms`)
			return response
		} catch (err) {
			const durationMs = Math.round(performance.now() - start)
			logger.error('RPC error', method, `${durationMs}ms`, err)
			throw err
		}
	}

/**
 * Creates a Connect transport for the organizer console with authentication and
 * logging interceptors.
 *
 * Deliberately organizer-local and minimal: it must NOT import the consumer's
 * `src/services/grpc-transport.ts` nor the sibling admin transport
 * (bundle-isolation / import-boundary rule — organizer code may only cross into
 * `shared/`). It keeps the two interceptors an organizer reviewer needs:
 * authentication (`organizer-auth-interceptor.ts`) and request/response logging.
 *
 * Accepts `IAuthService`, `ILogger`, and `AppConfig` as parameters rather than
 * calling `resolve()` internally so it can run outside a DI resolution context
 * without triggering AUR0002 (mirrors the consumer/admin transport factories).
 *
 * The organizer Connect server is served by the dedicated organizer API host.
 * The runtime `config.json` points `apiBaseUrl` at that host for the organizer
 * entry (one client serves every Organization — the org is resolved from the token),
 * so this transport targets `apiBaseUrl` directly.
 *
 * @param auth - Shared AuthService used to read the OIDC access token
 * @param logger - Logger scoped to the organizer transport
 * @param config - Resolved runtime AppConfig providing `apiBaseUrl`
 * @param language - The console language, read when a forced re-auth starts
 *   so the hosted login opens in it
 * @returns A configured Connect transport with logging and auth interceptors
 */
export const createOrganizerTransport = (
	auth: IAuthService,
	logger: ILogger,
	config: AppConfig,
	language: Pick<IConsoleLanguage, 'current'>,
) => {
	const loggingInterceptor = createLoggingInterceptor(logger)

	// Order (outer → inner): logging wraps everything; the auth interceptor,
	// closest to the call, sends a valid token and retries once on
	// Unauthenticated.
	return createConnectTransport({
		baseUrl: config.apiBaseUrl,
		// Shared client-side RPC deadline (see `AppConfig.rpcTimeoutMs`), applied
		// uniformly across all three apps so no organizer RPC can hang unbounded.
		defaultTimeoutMs: config.rpcTimeoutMs,
		interceptors: [
			loggingInterceptor,
			createOrganizerAuthInterceptor(auth, language),
		],
	})
}

/**
 * Creates a Connect transport for the organizer procedures callable without a
 * sign-in (`OrganizerService.SendSignInLinks`). It sends no token and never
 * starts a re-authentication: the caller has no session yet, and a token left
 * on the device from an earlier session must not be sent along.
 *
 * @param logger - Logger scoped to the organizer transport
 * @param config - Resolved runtime AppConfig providing `apiBaseUrl`
 * @returns A configured Connect transport with the logging interceptor only
 */
export const createOrganizerPublicTransport = (
	logger: ILogger,
	config: AppConfig,
) =>
	createConnectTransport({
		baseUrl: config.apiBaseUrl,
		defaultTimeoutMs: config.rpcTimeoutMs,
		interceptors: [createLoggingInterceptor(logger)],
	})

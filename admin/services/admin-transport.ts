import type { Interceptor } from '@connectrpc/connect'
import { createConnectTransport } from '@connectrpc/connect-web'
import type { ILogger } from 'aurelia'

import type { AppConfig } from '../../shared/config/app-config'
import type { IAuthService } from '../../shared/services/auth-service'
import { createAdminAuthRetryInterceptor } from './admin-auth-retry-interceptor'

/**
 * Creates a Connect transport for the admin console with authentication,
 * token-refresh-on-401, and logging interceptors.
 *
 * Deliberately admin-local and minimal: it must NOT import the consumer's
 * `src/services/grpc-transport.ts` (bundle-isolation / import-boundary rule —
 * admin code may only cross into `shared/`). It drops the consumer's OTEL and
 * transient-retry interceptors, keeping the three an admin reviewer needs:
 * bearer-token injection, silent-refresh-and-retry on `Unauthenticated`, and
 * request/response logging. The auth-retry interceptor is required because the
 * shared AuthService disables background silent-renew (`automaticSilentRenew:
 * false`); without it an expired access token is resent indefinitely and every
 * admin RPC fails with `unauthenticated: "exp" not satisfied` until a full
 * page reload (see `admin-auth-retry-interceptor.ts`).
 *
 * Accepts `IAuthService`, `ILogger`, and `AppConfig` as parameters rather than
 * calling `resolve()` internally so it can run outside a DI resolution context
 * without triggering AUR0002 (mirrors the consumer transport's documented
 * factory shape).
 *
 * Targets the dedicated admin API host (`adminApiBaseUrl`, i.e. `api.admin.{env}`)
 * served by the backend's separate admin Connect server. Falls back to
 * `apiBaseUrl` when `adminApiBaseUrl` is absent so the console keeps working
 * before the cutover sets the admin host.
 *
 * @param auth - Shared AuthService used to read the OIDC access token
 * @param logger - Logger scoped to the admin transport
 * @param config - Resolved runtime AppConfig providing `adminApiBaseUrl` (falls back to `apiBaseUrl`)
 * @returns A configured Connect transport with logging, auth, and auth-retry interceptors
 */
export const createAdminTransport = (
	auth: IAuthService,
	logger: ILogger,
	config: AppConfig,
) => {
	/** Injects the OIDC access token as a bearer token on every request. */
	const authInterceptor: Interceptor = (next) => async (req) => {
		try {
			const user = await auth.getUserManager().getUser()
			if (user?.access_token) {
				req.header.set('Authorization', `Bearer ${user.access_token}`)
			}
		} catch (err) {
			logger.error('Failed to get user from UserManager', err)
		}
		return await next(req)
	}

	/** Logs each Connect-RPC request/response with its wall-clock duration. */
	const loggingInterceptor: Interceptor = (next) => async (req) => {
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

	// Order (outer → inner): logging wraps everything; authInterceptor injects
	// the current token; the auth-retry interceptor (innermost, closest to the
	// call) catches Unauthenticated, silently refreshes, and retries with the
	// fresh token. Mirrors the consumer transport's auth/retry ordering.
	return createConnectTransport({
		baseUrl: config.adminApiBaseUrl ?? config.apiBaseUrl,
		// Shared client-side RPC deadline (see `AppConfig.rpcTimeoutMs`), applied
		// uniformly across all three apps so no admin RPC can hang unbounded.
		defaultTimeoutMs: config.rpcTimeoutMs,
		interceptors: [
			loggingInterceptor,
			authInterceptor,
			createAdminAuthRetryInterceptor(auth),
		],
	})
}

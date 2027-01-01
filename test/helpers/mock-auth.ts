import type { User } from 'oidc-client-ts'
import { type Mocked, vi } from 'vitest'

import type { IAuthService } from '../../src/services/auth-service'

export interface MockAuthConfig {
	isAuthenticated?: boolean
	user?: User | null
	ready?: Promise<void>
	/** Defaults to `isAuthenticated`; true alone is an expired, offline session. */
	hasStoredSession?: boolean
}

/** An IAuthService whose methods are spies and whose state a test can set. */
export type MockAuth = IAuthService & {
	-readonly [K in keyof IAuthService]: Mocked<IAuthService>[K]
}

/**
 * Creates a mock implementation of IAuthService for testing.
 * All methods are Vitest spy functions.
 *
 * @param config - Configuration for initial mock state
 */
export function createMockAuth(config: MockAuthConfig = {}): MockAuth {
	const defaultReady = Promise.resolve()

	const mockAuth = {
		user: config.user ?? null,
		isAuthenticated: config.isAuthenticated ?? false,
		ready: config.ready ?? defaultReady,
		hasStoredSession: vi
			.fn()
			.mockResolvedValue(
				config.hasStoredSession ?? config.isAuthenticated ?? false,
			),
		signIn: vi.fn().mockResolvedValue(undefined),
		signUp: vi.fn().mockResolvedValue(undefined),
		signOut: vi.fn().mockResolvedValue(undefined),
		handleCallback: vi.fn().mockResolvedValue({
			profile: { preferred_username: 'test-user' },
		} as User),
		getUserManager: vi.fn().mockReturnValue({
			getUser: vi.fn().mockResolvedValue(null),
		}),
		getAccessToken: vi
			.fn()
			.mockResolvedValue(config.user?.access_token ?? null),
		// Single-flight silent refresh (graceful-session-reauth). Defaults to a
		// failed refresh (null); tests override with the refreshed user.
		ensureFreshToken: vi.fn().mockResolvedValue(null),
		renewSession: vi.fn().mockResolvedValue(null),
		restoring: false,
		signedInThisLoad: false,
		storedSub: vi
			.fn()
			.mockReturnValue(config.user?.profile?.sub ?? 'stored-sub'),
		followOtherTabs: vi.fn(),
		// Involuntary-logout cleanup (publishes SignedOut + captures return-to).
		// Returns true = this caller should perform the redirect (single-shot latch).
		prepareForcedReauth: vi.fn().mockResolvedValue(true),
		releaseForcedReauthLatch: vi.fn(),
		takeReturnTo: vi.fn().mockReturnValue(null),
	}

	return mockAuth as unknown as MockAuth
}

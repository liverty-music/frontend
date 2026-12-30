import { vi } from 'vitest'

import type { IArtistStore } from '../../src/services/artist-store'
import type { IAuthService } from '../../src/services/auth-service'
import type { IConcertStore } from '../../src/services/concert-store'
import type { IFollowPlanStore } from '../../src/services/follow-plan-store'
import type { IFollowStore } from '../../src/services/follow-store'

/**
 * Creates a mock implementation of IConcertStore for testing.
 */
export function createMockConcertService(): Partial<IConcertStore> {
	return {
		artistsWithConcerts: new Set<string>(),
		artistsWithConcertsCount: 0,
		listByArtist: vi.fn().mockResolvedValue([]),
		listFollowed: vi.fn().mockResolvedValue([]),
		addArtistWithConcerts: vi.fn(),
	}
}

/**
 * Creates a mock implementation of IArtistStore for testing.
 */
export function createMockArtistServiceClient(): Partial<IArtistStore> {
	return {
		listTop: vi.fn().mockResolvedValue([]),
		listSimilar: vi.fn().mockResolvedValue([]),
		search: vi.fn().mockResolvedValue([]),
		revalidateLastTop: vi.fn().mockResolvedValue(undefined),
		listNamesakes: vi.fn().mockResolvedValue([]),
		chooseNamesake: vi.fn(),
		getClient: vi.fn().mockReturnValue({
			getTopArtists: vi.fn().mockResolvedValue({ artists: [] }),
			getSimilarArtists: vi.fn().mockResolvedValue({ artists: [] }),
		}),
	}
}

/**
 * Creates a mock implementation of IFollowStore for testing.
 */
export function createMockFollowStore(): Partial<IFollowStore> {
	return {
		followedArtists: [],
		followedIds: new Set<string>(),
		followedCount: 0,
		// FollowServiceClient now owns the persisted guest follow queue
		// (GuestService dissolved); expose an empty default so consumers reading
		// `guestFollows` during onboarding don't throw.
		guestFollows: [],
		follows: new Map(),
		listFollowed: vi.fn().mockResolvedValue(undefined),
		ensureLoaded: vi.fn().mockResolvedValue(undefined),
		atLimit: vi.fn().mockResolvedValue(false),
		isAtLimit: vi.fn().mockReturnValue(false),
		follow: vi.fn().mockResolvedValue('saved'),
		unfollow: vi.fn().mockResolvedValue('saved'),
		setHype: vi.fn().mockResolvedValue('saved'),
	}
}

/**
 * Creates a mock implementation of IAuthService for testing.
 * Defaults to unauthenticated (guest) state.
 */
export function createMockAuthService(): Partial<IAuthService> {
	return {
		isAuthenticated: false,
		login: vi.fn().mockResolvedValue(undefined),
		logout: vi.fn().mockResolvedValue(undefined),
	}
}

/**
 * Creates a mock implementation of IFollowPlanStore for testing: a LIVE
 * HOUSE plan that is read, with every call resolving.
 */
export function createMockFollowPlanStore(
	plan: Partial<NonNullable<IFollowPlanStore['plan']>> = {},
): Partial<IFollowPlanStore> {
	return {
		plan: {
			tier: 'liveHouse',
			status: 'active',
			keptArtistIds: [],
			billingPageAvailable: false,
			...plan,
		},
		followLimit: undefined,
		ensureLoaded: vi.fn().mockResolvedValue(undefined),
		refresh: vi.fn().mockResolvedValue(undefined),
		subscribe: vi.fn().mockResolvedValue('pi_secret'),
		setTier: vi.fn().mockResolvedValue(undefined),
		setKeptArtists: vi.fn().mockResolvedValue(undefined),
		openBillingPage: vi.fn().mockResolvedValue('https://billing.example'),
		paymentPending: false,
		awaitPaidTier: vi.fn().mockResolvedValue('hall'),
	}
}

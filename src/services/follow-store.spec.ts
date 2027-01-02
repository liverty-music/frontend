import { Code, ConnectError } from '@connectrpc/connect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { Snack } from '../../shared/ui/snack-bar/snack'
import {
	reactions,
	seededRandom,
	SimulatedServer,
} from '../../test/helpers/simulated-server'
import type { ILocalStorage } from '../adapter/storage/local-storage'
import { guestMergedReceiptKey } from '../constants/storage-keys'
import type { Artist } from '../entities/artist'
import {
	DEFAULT_HYPE,
	type FollowedArtist,
	type GuestFollowedArtist,
	type GuestHypeSetBy,
	type Hype,
} from '../entities/follow'
import { Events } from '../lib/analytics/analytics-service'
import { GuestMigrationRequested } from './events/guest-migration-requested'
import { SignedOut } from './events/signed-out'
import { DailyFollowCapError, FollowLimitReachedError } from './follow-refusal'

// ── Mocks ──────────────────────────────────────────────────────────────────

const scopedLogger = {
	info: vi.fn(),
	warn: vi.fn(),
	error: vi.fn(),
	debug: vi.fn(),
}
const mockLogger = {
	scopeTo: () => scopedLogger,
}

const mockAuth = {
	isAuthenticated: true,
	user: { profile: { sub: 'sub-1' } } as { profile: { sub: string } } | null,
}

const mockRpcClient = {
	list: vi.fn(async (): Promise<FollowedArtist[]> => []),
	follow: vi.fn(async (_id: string) => undefined),
	unfollow: vi.fn(async (_id: string) => undefined),
	setHype: vi.fn(async (_id: string, _hype: Hype) => undefined),
}

const mockConcertStore = {
	invalidateFollowerCache: vi.fn(),
	forgetRendered: vi.fn(),
}

// A closed prompt card comes back when the fan follows or changes a hype level.
const mockPromptCards = { rearm: vi.fn() }

// FollowStore now hydrates the guest follow queue from the guest-storage adapter
// on construction (FollowServiceClient is dissolved). Drive it via a mutable
// seed array that loadFollows returns and saveFollows mirrors back.
let guestSeed: GuestFollowedArtist[] = []
const saveFollows = vi.fn((follows: readonly GuestFollowedArtist[]) => {
	guestSeed = follows.map((f) => ({ ...f }))
})
vi.mock('../adapter/storage/guest-storage', () => ({
	GUEST_FOLLOWS_KEY: 'guest.followedArtists',
	loadFollows: vi.fn(() => guestSeed.map((f) => ({ ...f }))),
	saveFollows: (follows: readonly GuestFollowedArtist[]) =>
		saveFollows(follows),
}))

const lsMap = new Map<string, string>()
const mockStorage: ILocalStorage = {
	getItem: vi.fn((k: string) => lsMap.get(k) ?? null),
	setItem: vi.fn((k: string, v: string) => {
		lsMap.set(k, v)
	}),
	removeItem: vi.fn((k: string) => {
		lsMap.delete(k)
	}),
	removeByPrefix: vi.fn((prefix: string) => {
		for (const k of [...lsMap.keys()]) {
			if (k.startsWith(prefix)) lsMap.delete(k)
		}
	}),
}

// Capture EA subscriptions so the test can fire GuestMigrationRequested / SignedOut.
type Handler = (event: unknown) => void
const subscriptions = new Map<unknown, Handler>()
const mockEa = {
	subscribe: vi.fn((channel: unknown, handler: Handler) => {
		subscriptions.set(channel, handler)
		return { dispose: vi.fn() }
	}),
	publish: vi.fn(),
}

const mockHaptic = {
	tap: vi.fn(),
	confirm: vi.fn(),
	pulse: vi.fn(),
}

const mockAnalytics = { capture: vi.fn() }

// The fan's plan: the limit a signed-in follow is checked against.
const mockFollowPlan = {
	plan: undefined as unknown,
	followLimit: undefined as number | undefined,
	ensureLoaded: vi.fn(async () => undefined),
}

const mockI18n = {
	tr: vi.fn((key: string, options?: Record<string, unknown>) =>
		options ? `${key} ${JSON.stringify(options)}` : key,
	),
}

vi.mock('aurelia', async (importOriginal) => {
	const actual = await importOriginal<typeof import('aurelia')>()
	return {
		...actual,
		resolve: vi.fn((token: unknown) => {
			const map: Record<string, unknown> = {
				ILogger: mockLogger,
				// Key actions add a step for the error report.
				IErrorBoundaryService: { addBreadcrumb: () => {} },
				IAnalyticsService: mockAnalytics,
				IAuthService: mockAuth,
				IFollowRpcClient: mockRpcClient,
				IConcertStore: mockConcertStore,
				IPromptCardService: mockPromptCards,
				ILocalStorage: mockStorage,
				IEventAggregator: mockEa,
				IHapticService: mockHaptic,
				IFollowPlanStore: mockFollowPlan,
				I18N: mockI18n,
			}
			const tokenAny = token as { friendlyName?: string }
			return map[tokenAny.friendlyName ?? ''] ?? {}
		}),
		observable: actual.observable,
	}
})

import { FollowStore } from './follow-store'

function makeArtist(id: string, name: string): Artist {
	return { id, name } as Artist
}

function makeFollow(
	id: string,
	hype: Hype = DEFAULT_HYPE,
	hypeSetBy: GuestHypeSetBy = hype === DEFAULT_HYPE ? 'default' : 'fan',
): GuestFollowedArtist {
	return { artist: makeArtist(id, `Artist ${id}`), hype, hypeSetBy }
}

function makeFollowedArtist(id: string, name: string): GuestFollowedArtist {
	return {
		artist: makeArtist(id, name),
		hype: DEFAULT_HYPE,
		hypeSetBy: 'default',
	}
}

describe('FollowStore', () => {
	let sut: FollowStore

	beforeEach(() => {
		vi.clearAllMocks()
		subscriptions.clear()
		lsMap.clear()
		guestSeed = []
		mockAuth.isAuthenticated = true
		mockFollowPlan.plan = { tier: 'liveHouse' }
		mockFollowPlan.followLimit = 30
		// clearAllMocks keeps the answers a test queued or overrode: start each
		// test with a server that accepts every call.
		mockRpcClient.list.mockReset().mockImplementation(async () => [])
		mockRpcClient.follow.mockReset().mockImplementation(async () => undefined)
		mockRpcClient.unfollow.mockReset().mockImplementation(async () => undefined)
		mockRpcClient.setHype.mockReset().mockImplementation(async () => undefined)
		sut = new FollowStore()
	})

	/** Reads a follow list with these artists, as a screen that opens does. */
	async function show(...artists: Artist[]): Promise<void> {
		mockRpcClient.list.mockResolvedValueOnce(
			artists.map((artist) => ({
				artist,
				hype: DEFAULT_HYPE,
				hypeSetBy: 'default' as const,
			})),
		)
		await sut.listFollowed()
		mockRpcClient.list.mockClear()
	}

	describe('who set each hype level', () => {
		it.each([
			['default', false],
			['inference', false],
			['fan', true],
		] as const)(
			'a signed-in fan with a level set by %s has chosen one: %s',
			async (hypeSetBy, chosen) => {
				mockRpcClient.list.mockResolvedValueOnce([
					{ artist: makeArtist('a', 'A'), hype: 'away', hypeSetBy },
				])

				await sut.listFollowed()

				expect(sut.fanHasSetHype).toBe(chosen)
			},
		)

		it('a level the fan sets is theirs at once, also the default level', async () => {
			await show(makeArtist('a', 'A'))

			await sut.setHype('a', DEFAULT_HYPE)

			expect(sut.fanHasSetHype).toBe(true)
		})

		it('a guest has chosen a level only after setting one', async () => {
			mockAuth.isAuthenticated = false
			await sut.follow(makeArtist('a', 'A'))
			expect(sut.fanHasSetHype).toBe(false)

			await sut.setHype('a', 'away')

			expect(sut.fanHasSetHype).toBe(true)
		})
	})

	function fireMigrationRequested(userId: string): Promise<void> {
		const handler = subscriptions.get(GuestMigrationRequested)
		handler?.(new GuestMigrationRequested(userId))
		// Migration runs as a fire-and-forget promise inside the handler; flush
		// the microtask queue so its awaits settle before assertions.
		return Promise.resolve()
	}

	describe('follow — pulse', () => {
		// @spec components/infrastructure/fan/web/global/app-shell "A follow is confirmed by a pulse"
		it('gives a short pulse when the fan follows an artist', async () => {
			await sut.follow(makeArtist('a1', 'One'))

			expect(mockHaptic.confirm).toHaveBeenCalledOnce()
		})
	})

	describe('follow — cache invalidation', () => {
		// @spec components/infrastructure/fan/web/route/timetable "After a follow or a hype change"
		it('calls invalidateFollowerCache on successful follow', async () => {
			mockRpcClient.follow.mockResolvedValueOnce(undefined)
			const artist = makeArtist('a1', 'Artist One')

			await sut.follow(artist)

			expect(mockConcertStore.invalidateFollowerCache).toHaveBeenCalledOnce()
		})

		// @spec components/infrastructure/fan/web/route/timetable "A change that is not saved"
		it('does NOT call invalidateFollowerCache when follow RPC fails', async () => {
			mockRpcClient.follow.mockRejectedValueOnce(new Error('network error'))
			const artist = makeArtist('a1', 'Artist One')

			await expect(sut.follow(artist)).rejects.toThrow('network error')

			expect(mockConcertStore.invalidateFollowerCache).not.toHaveBeenCalled()
		})

		it('rolls back the optimistic projection when the follow RPC fails', async () => {
			mockRpcClient.follow.mockRejectedValueOnce(new Error('network error'))
			const artist = makeArtist('a1', 'Artist One')

			await expect(sut.follow(artist)).rejects.toThrow('network error')

			expect(sut.followedArtists).toEqual([])
		})
	})

	describe('re-arming the prompt cards', () => {
		// @spec components/infrastructure/fan/web/global/prompt-card "Closed card comes back after a follow"
		it('re-arms after a signed-in follow and not after a failed one', async () => {
			mockRpcClient.follow.mockRejectedValueOnce(new Error('network error'))
			await expect(sut.follow(makeArtist('a1', 'One'))).rejects.toThrow()
			expect(mockPromptCards.rearm).not.toHaveBeenCalled()

			await sut.follow(makeArtist('a1', 'One'))

			expect(mockPromptCards.rearm).toHaveBeenCalledOnce()
		})

		// @spec components/infrastructure/fan/web/global/prompt-card "Closed card comes back after a follow"
		it('re-arms after a guest follow', async () => {
			mockAuth.isAuthenticated = false

			await sut.follow(makeArtist('a1', 'One'))

			expect(mockPromptCards.rearm).toHaveBeenCalledOnce()
		})

		// @spec components/infrastructure/fan/web/global/prompt-card "Closed card comes back after a hype change"
		it('re-arms after a signed-in hype change and not after a failed one', async () => {
			mockRpcClient.setHype.mockRejectedValueOnce(new Error('unavailable'))
			await expect(sut.setHype('a1', 'nearby')).rejects.toThrow()
			expect(mockPromptCards.rearm).not.toHaveBeenCalled()

			await sut.setHype('a1', 'nearby')

			expect(mockPromptCards.rearm).toHaveBeenCalledOnce()
		})

		// @spec components/infrastructure/fan/web/global/prompt-card "Closed card comes back after a hype change"
		it('re-arms after a guest hype change', async () => {
			mockAuth.isAuthenticated = false
			guestSeed = [makeFollowedArtist('g1', 'One')]
			sut = new FollowStore()

			await sut.setHype('g1', 'away')

			expect(mockPromptCards.rearm).toHaveBeenCalledOnce()
		})
	})

	describe('follow at the plan limit', () => {
		function guestFollows(count: number): GuestFollowedArtist[] {
			return Array.from({ length: count }, (_, i) => makeFollow(`g${i}`))
		}

		it('keeps no 31st follow for a guest and refuses it at the limit', async () => {
			mockAuth.isAuthenticated = false
			guestSeed = guestFollows(30)
			sut = new FollowStore()
			saveFollows.mockClear()

			await expect(sut.follow(makeArtist('new', 'New'))).rejects.toBeInstanceOf(
				FollowLimitReachedError,
			)

			expect(sut.guestFollows).toHaveLength(30)
			expect(saveFollows).not.toHaveBeenCalled()
			expect(mockRpcClient.follow).not.toHaveBeenCalled()
		})

		it('keeps a guest follow below 30', async () => {
			mockAuth.isAuthenticated = false
			guestSeed = guestFollows(29)
			sut = new FollowStore()

			await sut.follow(makeArtist('new', 'New'))

			expect(sut.guestFollows).toHaveLength(30)
		})

		it('refuses a signed-in follow at the tier limit without asking the server', async () => {
			await show(
				...Array.from({ length: 30 }, (_, i) => makeArtist(`a${i}`, `A${i}`)),
			)

			await expect(sut.follow(makeArtist('new', 'New'))).rejects.toBeInstanceOf(
				FollowLimitReachedError,
			)

			expect(mockRpcClient.follow).not.toHaveBeenCalled()
			expect(sut.followedCount).toBe(30)
		})

		it('reads the plan before checking when it has not been read', async () => {
			mockFollowPlan.plan = undefined
			mockFollowPlan.followLimit = undefined

			await sut.follow(makeArtist('new', 'New'))

			expect(mockFollowPlan.ensureLoaded).toHaveBeenCalledOnce()
			expect(mockRpcClient.follow).toHaveBeenCalledWith('new')
		})

		it('follows once when a second tap comes while the plan is read', async () => {
			mockFollowPlan.plan = undefined
			mockFollowPlan.followLimit = undefined
			const artist = makeArtist('new', 'New')

			await Promise.all([sut.follow(artist), sut.follow(artist)])

			expect(mockRpcClient.follow).toHaveBeenCalledOnce()
			expect(sut.followedArtists.filter((a) => a.id === 'new')).toHaveLength(1)
		})

		it('rolls back and refuses when the server says the fan is at the limit', async () => {
			mockRpcClient.follow.mockRejectedValueOnce(
				new ConnectError('limit', Code.FailedPrecondition),
			)

			await expect(sut.follow(makeArtist('new', 'New'))).rejects.toBeInstanceOf(
				FollowLimitReachedError,
			)

			expect(sut.followedIds.has('new')).toBe(false)
		})

		it('rolls back and reports the daily cap when the server refuses for it', async () => {
			mockRpcClient.follow.mockRejectedValueOnce(
				new ConnectError('cap', Code.ResourceExhausted),
			)

			await expect(sut.follow(makeArtist('new', 'New'))).rejects.toBeInstanceOf(
				DailyFollowCapError,
			)

			expect(sut.followedIds.has('new')).toBe(false)
		})
	})

	describe('signed-in unfollow', () => {
		// @spec components/infrastructure/fan/web/route/discovery "Unfollow an artist"
		it('drops the artist from the count before the server answers', async () => {
			let answer: () => void = () => {}
			mockRpcClient.unfollow.mockReturnValueOnce(
				new Promise<undefined>((r) => {
					answer = () => r(undefined)
				}),
			)
			await show(makeArtist('a1', 'One'), makeArtist('a2', 'Two'))

			const unfollowed = sut.unfollow('a1')

			expect(sut.followedCount).toBe(1)
			expect(sut.followedIds.has('a1')).toBe(false)
			answer()
			await unfollowed
			expect(sut.followedArtists.map((a) => a.id)).toEqual(['a2'])
		})

		// @spec components/infrastructure/fan/web/route/discovery "Unfollow an artist"
		it('puts the artist back at its old place and rethrows when the server refuses', async () => {
			const error = new ConnectError('down', Code.Unavailable)
			mockRpcClient.unfollow.mockRejectedValueOnce(error)
			await show(
				makeArtist('a1', 'One'),
				makeArtist('a2', 'Two'),
				makeArtist('a3', 'Three'),
			)

			await expect(sut.unfollow('a2')).rejects.toBe(error)

			expect(sut.followedArtists.map((a) => a.id)).toEqual(['a1', 'a2', 'a3'])
			expect(mockHaptic.confirm).not.toHaveBeenCalled()
		})
	})

	describe('unfollow and the artists kept off the tier list image', () => {
		const KEY = 'my-artists.tierExcluded'
		const kept = () => JSON.parse(localStorage.getItem(KEY) ?? '[]')

		beforeEach(() => localStorage.setItem(KEY, JSON.stringify(['a1', 'a2'])))

		it('forgets a signed-in fan’s unfollowed artist', async () => {
			await show(makeArtist('a1', 'One'))

			await sut.unfollow('a1')

			expect(kept()).toEqual(['a2'])
		})

		it('keeps it when the server refuses the unfollow', async () => {
			mockRpcClient.unfollow.mockRejectedValueOnce(new Error('network error'))
			await show(makeArtist('a1', 'One'))

			await expect(sut.unfollow('a1')).rejects.toThrow('network error')

			expect(kept()).toEqual(['a1', 'a2'])
		})

		it('forgets a guest’s unfollowed artist', async () => {
			mockAuth.isAuthenticated = false

			await sut.unfollow('a2')

			expect(kept()).toEqual(['a1'])
		})
	})

	describe('unfollow — cache invalidation', () => {
		it('calls invalidateFollowerCache on successful unfollow', async () => {
			mockRpcClient.unfollow.mockResolvedValueOnce(undefined)
			// Seed followedArtists so the filter doesn't no-op into empty
			await show(makeArtist('a1', 'Artist One'))

			await sut.unfollow('a1')

			expect(mockConcertStore.invalidateFollowerCache).toHaveBeenCalledOnce()
		})

		it('does NOT call invalidateFollowerCache when unfollow RPC fails', async () => {
			mockRpcClient.unfollow.mockRejectedValueOnce(new Error('network error'))
			await show(makeArtist('a1', 'Artist One'))

			await expect(sut.unfollow('a1')).rejects.toThrow('network error')

			expect(mockConcertStore.invalidateFollowerCache).not.toHaveBeenCalled()
		})
	})

	describe('hype change — cache invalidation', () => {
		// @spec components/infrastructure/fan/web/route/timetable "After a follow or a hype change"
		it('drops the loaded concerts when a hype change is saved', async () => {
			await sut.setHype('a1', 'nearby')

			expect(mockConcertStore.invalidateFollowerCache).toHaveBeenCalledOnce()
		})

		// @spec components/infrastructure/fan/web/route/timetable "A change that is not saved"
		it('keeps the loaded concerts when a hype change fails', async () => {
			mockRpcClient.setHype.mockRejectedValueOnce(new Error('unavailable'))

			await expect(sut.setHype('a1', 'nearby')).rejects.toThrow('unavailable')

			expect(mockConcertStore.invalidateFollowerCache).not.toHaveBeenCalled()
		})
	})

	describe('hype levels after a journey (rereadHype)', () => {
		it('re-reads the follow list past the session load and returns the level', async () => {
			mockRpcClient.list.mockResolvedValue([makeFollow('a1')])
			await sut.ensureLoaded()
			mockRpcClient.list.mockResolvedValue([makeFollow('a1', 'away')])

			expect(await sut.rereadHype('a1')).toBe('away')

			expect(mockRpcClient.list).toHaveBeenCalledTimes(2)
			expect(sut.hypeByArtist.get('a1')).toBe('away')
		})

		it('drops the rendered timetable only when the level changed', async () => {
			mockRpcClient.list.mockResolvedValue([makeFollow('a1')])
			await sut.listFollowed()

			await sut.rereadHype('a1')
			expect(mockConcertStore.invalidateFollowerCache).not.toHaveBeenCalled()

			mockRpcClient.list.mockResolvedValue([makeFollow('a1', 'away')])
			await sut.rereadHype('a1')
			expect(mockConcertStore.invalidateFollowerCache).toHaveBeenCalledOnce()
		})

		it('records a saved level, so an undone raise shows the fan level', async () => {
			mockRpcClient.list.mockResolvedValue([makeFollow('a1', 'away')])
			await sut.listFollowed()

			await sut.setHype('a1', 'nearby')

			expect(sut.hypeByArtist.get('a1')).toBe('nearby')
		})

		it('keeps the level when the save fails', async () => {
			mockRpcClient.list.mockResolvedValue([makeFollow('a1', 'away')])
			await sut.listFollowed()
			mockRpcClient.setHype.mockRejectedValueOnce(new Error('unavailable'))

			await expect(sut.setHype('a1', 'nearby')).rejects.toThrow('unavailable')

			expect(sut.hypeByArtist.get('a1')).toBe('away')
		})

		it('forgets the levels on sign-out', async () => {
			mockRpcClient.list.mockResolvedValue([makeFollow('a1', 'away')])
			await sut.listFollowed()

			sut.clear()

			expect(sut.hypeByArtist.size).toBe(0)
		})
	})

	describe('ensureLoaded', () => {
		it('loads the signed-in follow list once and shares it between callers', async () => {
			mockRpcClient.list.mockResolvedValue([makeFollowedArtist('a1', 'One')])

			await Promise.all([sut.ensureLoaded(), sut.ensureLoaded()])
			await sut.ensureLoaded()

			expect(mockRpcClient.list).toHaveBeenCalledOnce()
			expect(sut.followedArtists).toEqual([makeArtist('a1', 'One')])
		})

		it('retries on the next call after a failed load', async () => {
			mockRpcClient.list
				.mockRejectedValueOnce(new Error('unavailable'))
				.mockResolvedValueOnce([makeFollowedArtist('a1', 'One')])

			await expect(sut.ensureLoaded()).rejects.toThrow('unavailable')
			await sut.ensureLoaded()

			expect(mockRpcClient.list).toHaveBeenCalledTimes(2)
		})

		it('loads again after the session is cleared', async () => {
			mockRpcClient.list.mockResolvedValue([])
			await sut.ensureLoaded()

			sut.clear()
			await sut.ensureLoaded()

			expect(mockRpcClient.list).toHaveBeenCalledTimes(2)
		})
	})

	describe('listFollowed', () => {
		// @spec components/infrastructure/fan/web/route/timetable "The levels are read on each load"
		it('asks the server on each call', async () => {
			await sut.listFollowed()
			await sut.listFollowed()

			expect(mockRpcClient.list).toHaveBeenCalledTimes(2)
		})

		it('sets followedArtists to the mapped Artist array when authenticated', async () => {
			mockRpcClient.list.mockResolvedValueOnce([
				makeFollowedArtist('a1', 'Artist One'),
				makeFollowedArtist('a2', 'Artist Two'),
			])

			await sut.listFollowed()

			expect(sut.followedArtists).toEqual([
				makeArtist('a1', 'Artist One'),
				makeArtist('a2', 'Artist Two'),
			])
		})

		// @spec components/infrastructure/fan/web/route/discovery "Seeds come from the follows kept on the device"
		it('keeps the signed-in list on the device for the next start, per account', async () => {
			mockRpcClient.list.mockResolvedValueOnce([
				makeFollowedArtist('a1', 'Artist One'),
			])

			await sut.listFollowed()

			expect(sut.keptFollowedArtists().map((a) => a.id)).toEqual(['a1'])
			mockAuth.user = { profile: { sub: 'sub-2' } }
			expect(sut.keptFollowedArtists()).toEqual([])
			mockAuth.user = { profile: { sub: 'sub-1' } }
		})

		it('sets followedArtists from guest storage follows when not authenticated', async () => {
			mockAuth.isAuthenticated = false
			guestSeed = [makeFollowedArtist('g1', 'Guest Artist')]
			// Reconstruct so the guest queue hydrates from the new seed.
			sut = new FollowStore()

			await sut.listFollowed()

			expect(sut.followedArtists).toEqual([makeArtist('g1', 'Guest Artist')])
		})

		it('sets followedArtists to [] when result is empty', async () => {
			await show(makeArtist('stale', 'Stale Artist'))
			mockRpcClient.list.mockResolvedValueOnce([])

			await sut.listFollowed()

			expect(sut.followedArtists).toEqual([])
		})
	})

	describe('guest follow queue (localStorage-backed, no RPC)', () => {
		beforeEach(() => {
			mockAuth.isAuthenticated = false
		})

		it('reports a guest follow with the artist and the new count', async () => {
			// @spec components/infrastructure/fan/web/route/discovery "Guest follows a fifth artist"
			guestSeed = ['g1', 'g2', 'g3', 'g4'].map((id) => makeFollow(id))
			sut = new FollowStore()

			await sut.follow(makeArtist('g5', 'Fifth'))

			expect(mockAnalytics.capture).toHaveBeenCalledOnce()
			expect(mockAnalytics.capture).toHaveBeenCalledWith(
				Events.ArtistFollowGuest,
				{ artist_id: 'g5', followed_count: 5, source: 'other' },
			)
		})

		it.each([
			['/concerts/019c8655-7a05-71ef-82b4-a4ac2494e29f', 'concert_page'],
			['/discovery', 'discovery'],
			['/my-artists', 'other'],
		])(
			'names the screen of a guest follow on %s as %s',
			async (path, source) => {
				// @spec components/infrastructure/fan/web/global/analytics "Follow from a Concert page"
				window.history.replaceState(null, '', path)
				sut = new FollowStore()

				await sut.follow(makeArtist('g1', 'First'))

				expect(mockAnalytics.capture).toHaveBeenCalledWith(
					Events.ArtistFollowGuest,
					expect.objectContaining({ source }),
				)
				window.history.replaceState(null, '', '/')
			},
		)

		// @spec components/infrastructure/fan/web/global/analytics "Guest unfollows"
		it('reports a guest unfollow with the artist and the count that is left', async () => {
			guestSeed = ['g1', 'g2', 'g3', 'g4', 'g5'].map((id) => makeFollow(id))
			sut = new FollowStore()

			await sut.unfollow('g2')
			// Not followed any more: nothing to report.
			await sut.unfollow('g2')

			expect(mockAnalytics.capture.mock.calls).toEqual([
				[Events.ArtistUnfollowGuest, { artist_id: 'g2', followed_count: 4 }],
			])
		})

		// @spec components/infrastructure/fan/web/global/analytics "Guest raises a level"
		// @spec components/infrastructure/fan/web/global/analytics "Guest picks the same level again"
		it("reports a guest's new hype level once, not the same level again", async () => {
			guestSeed = [makeFollowedArtist('g1', 'One')]
			sut = new FollowStore()

			await sut.setHype('g1', 'away')
			await sut.setHype('g1', 'away')

			expect(mockAnalytics.capture.mock.calls).toEqual([
				[Events.ArtistHypeChangeGuest, { artist_id: 'g1', hype: 'away' }],
			])
		})

		it('reports the default level a guest picks for the first time', async () => {
			guestSeed = [makeFollowedArtist('g1', 'One')]
			sut = new FollowStore()

			await sut.setHype('g1', DEFAULT_HYPE)

			expect(mockAnalytics.capture.mock.calls).toEqual([
				[Events.ArtistHypeChangeGuest, { artist_id: 'g1', hype: DEFAULT_HYPE }],
			])
		})

		// @spec components/infrastructure/fan/web/global/analytics "Signed-in fan"
		it("reports no signed-in fan's unfollow or hype change", async () => {
			mockAuth.isAuthenticated = true
			await show(makeArtist('s1', 'One'), makeArtist('s2', 'Two'))

			await sut.unfollow('s1')
			await sut.setHype('s2', 'away')

			expect(mockRpcClient.unfollow).toHaveBeenCalledOnce()
			expect(mockRpcClient.setHype).toHaveBeenCalledOnce()
			expect(mockAnalytics.capture).not.toHaveBeenCalled()
		})

		it('does not report a signed-in follow (the server reports it)', async () => {
			mockAuth.isAuthenticated = true

			await sut.follow(makeArtist('s1', 'Signed in'))

			expect(mockAnalytics.capture).not.toHaveBeenCalled()
		})

		// @spec components/infrastructure/fan/web/route/discovery "Guest follow default hype level"
		it('persists a guest follow with NO RPC and exposes it via guestFollows', async () => {
			await sut.follow(makeArtist('g1', 'Guest One'))

			expect(sut.guestFollows.map((f) => f.artist.id)).toEqual(['g1'])
			expect(sut.guestFollows[0].hype).toBe('nearby')
			expect(saveFollows).toHaveBeenCalled()
			expect(mockRpcClient.follow).not.toHaveBeenCalled()
		})

		it('drops the timetable rendered for the old follow set on a guest follow and unfollow', async () => {
			await sut.follow(makeArtist('g1', 'Guest One'))
			expect(mockConcertStore.invalidateFollowerCache).toHaveBeenCalledTimes(1)

			await sut.unfollow('g1')
			expect(mockConcertStore.invalidateFollowerCache).toHaveBeenCalledTimes(2)
		})

		it('removeGuestFollows drains a batch in a single persist', async () => {
			guestSeed = [
				makeFollowedArtist('g1', 'One'),
				makeFollowedArtist('g2', 'Two'),
				makeFollowedArtist('g3', 'Three'),
			]
			sut = new FollowStore()

			sut.removeGuestFollows(['g1', 'g3'])

			expect(sut.guestFollows.map((f) => f.artist.id)).toEqual(['g2'])
			expect(saveFollows).toHaveBeenCalledTimes(1)
		})

		it('clearGuestFollows empties the persisted queue', async () => {
			guestSeed = [makeFollowedArtist('g1', 'One')]
			sut = new FollowStore()

			sut.clearGuestFollows()

			expect(sut.guestFollows).toHaveLength(0)
		})

		// @spec components/infrastructure/fan/web/route/discovery "Unfollow an artist"
		it('drops a guest unfollow from the count at once', async () => {
			await sut.follow(makeArtist('g1', 'One'))
			await sut.follow(makeArtist('g2', 'Two'))
			expect(sut.followedCount).toBe(2)

			const unfollowed = sut.unfollow('g1')

			expect(sut.followedCount).toBe(1)
			await unfollowed
		})

		it('setHype persists a guest hype change with NO RPC', async () => {
			guestSeed = [makeFollowedArtist('g1', 'One')]
			sut = new FollowStore()

			await sut.setHype('g1', 'away')

			expect(sut.guestFollows[0]?.hype).toBe('away')
			expect(mockRpcClient.setHype).not.toHaveBeenCalled()
		})

		// @spec components/infrastructure/fan/web/route/discovery "Guest user follows artist via bubble tap"
		// @spec components/infrastructure/fan/web/route/discovery "Follow RPC called on bubble tap"
		it('keeps a guest follow on the device and sends no follow request', async () => {
			await sut.follow(makeArtist('g1', 'Guest One'))

			expect(sut.followedIds.has('g1')).toBe(true)
			expect(guestSeed.map((f) => f.artist.id)).toEqual(['g1'])
			expect(mockRpcClient.follow).not.toHaveBeenCalled()
		})

		// @spec stories/merge-guest-data-on-signup "Followed artists stored locally with hype"
		it('stores a new guest follow at the default level, set by default', async () => {
			await sut.follow(makeArtist('g1', 'Guest One'))

			expect(guestSeed).toEqual([
				expect.objectContaining({
					artist: expect.objectContaining({ id: 'g1' }),
					hype: DEFAULT_HYPE,
					hypeSetBy: 'default',
				}),
			])
		})

		// @spec stories/merge-guest-data-on-signup "Hype update stored inline in follow entry"
		it('marks a guest hype change as set by the fan, also for the default level', async () => {
			guestSeed = [
				makeFollowedArtist('g1', 'One'),
				makeFollowedArtist('g2', 'Two'),
			]
			sut = new FollowStore()

			await sut.setHype('g1', 'away')
			await sut.setHype('g2', DEFAULT_HYPE)

			expect(guestSeed.map((f) => [f.artist.id, f.hype, f.hypeSetBy])).toEqual([
				['g1', 'away', 'fan'],
				['g2', DEFAULT_HYPE, 'fan'],
			])
		})
	})

	describe('GuestMigrationRequested → migrate', () => {
		beforeEach(() => {
			// Migration moves the guest queue to the backend, so the queue must be
			// populated; auth state does not gate the migration RPC calls.
			mockAuth.isAuthenticated = false
		})

		it('reports how many follows the finished merge carried over', async () => {
			guestSeed = ['a1', 'a2', 'a3', 'a4', 'a5'].map((id) => makeFollow(id))
			sut = new FollowStore()

			await sut.migrateGuestFollows('user-1')
			// A later callback finds the receipt: not reported again.
			await sut.migrateGuestFollows('user-1')

			expect(mockAnalytics.capture.mock.calls).toEqual([
				[Events.GuestFollowsMerged, { merged_count: 5 }],
			])
		})

		it('drops the concert lists read while it ran, and says that it ended', async () => {
			guestSeed = ['a1', 'a2'].map((id) => makeFollow(id))
			sut = new FollowStore()

			await sut.migrateGuestFollows('user-1')

			expect(mockConcertStore.invalidateFollowerCache).toHaveBeenCalledOnce()
			expect(sut.merges).toBe(1)
		})

		it('keeps the concert lists when there was nothing to merge', async () => {
			sut = new FollowStore()

			await sut.migrateGuestFollows('user-1')

			expect(mockConcertStore.invalidateFollowerCache).not.toHaveBeenCalled()
			expect(sut.merges).toBe(0)
		})

		// Every tab loads the account after a sign-in, so two merges can start.
		it('merges once when two tabs merge at the same time', async () => {
			guestSeed = ['a1', 'a2'].map((id) => makeFollow(id))
			sut = new FollowStore()

			await Promise.all([
				sut.migrateGuestFollows('user-1'),
				sut.migrateGuestFollows('user-1'),
			])

			expect(mockRpcClient.follow).toHaveBeenCalledTimes(2)
			expect(mockAnalytics.capture.mock.calls).toEqual([
				[Events.GuestFollowsMerged, { merged_count: 2 }],
			])
		})

		it('reads the concerts again when another tab has merged the follows', async () => {
			guestSeed = ['a1', 'a2'].map((id) => makeFollow(id))
			sut = new FollowStore()
			mockAuth.isAuthenticated = true

			// The other tab's one write at the end of its merge.
			guestSeed = []
			window.dispatchEvent(
				new StorageEvent('storage', { key: 'guest.followedArtists' }),
			)
			// This tab's User is loaded only now, and nothing is left to merge.
			await sut.migrateGuestFollows('user-1')

			expect(mockRpcClient.follow).not.toHaveBeenCalled()
			expect(mockConcertStore.invalidateFollowerCache).toHaveBeenCalled()
			expect(sut.merges).toBe(1)
		})

		it('reports a merge with no guest follows as zero', async () => {
			sut = new FollowStore()

			await sut.migrateGuestFollows('user-1')

			expect(mockAnalytics.capture).toHaveBeenCalledWith(
				Events.GuestFollowsMerged,
				{ merged_count: 0 },
			)
		})

		it('does not report a merge that left failed items', async () => {
			guestSeed = [makeFollow('a1'), makeFollow('a2')]
			mockRpcClient.follow.mockImplementation(async (id: string) => {
				if (id === 'a2') throw new Error('unavailable')
			})
			sut = new FollowStore()

			await sut.migrateGuestFollows('user-1')

			expect(mockAnalytics.capture).not.toHaveBeenCalled()
		})

		// @spec stories/choose-a-follow-plan "Guest taps a 31st artist and signs up"
		it('carries the 30 follows of a guest refused a 31st to the new account', async () => {
			guestSeed = Array.from({ length: 30 }, (_, i) => makeFollow(`a${i}`))
			mockAuth.isAuthenticated = false
			sut = new FollowStore()
			await expect(
				sut.follow(makeArtist('a30', 'Artist a30')),
			).rejects.toBeInstanceOf(FollowLimitReachedError)

			mockAuth.isAuthenticated = true
			await sut.migrateGuestFollows('user-1')

			expect(mockRpcClient.follow.mock.calls.map(([id]) => id)).toEqual(
				Array.from({ length: 30 }, (_, i) => `a${i}`),
			)
			expect(sut.guestFollows).toHaveLength(0)
		})

		// @spec stories/merge-guest-data-on-signup "Guest data cleared after merge"
		it('follows each guest artist, drains the batch, and writes the receipt', async () => {
			guestSeed = [makeFollow('a1'), makeFollow('a2')]
			sut = new FollowStore()

			await sut.migrateGuestFollows('user-1')

			expect(mockRpcClient.follow).toHaveBeenCalledTimes(2)
			expect(mockRpcClient.follow).toHaveBeenCalledWith('a1')
			expect(mockRpcClient.follow).toHaveBeenCalledWith('a2')
			// Batched drain emptied the queue.
			expect(sut.guestFollows).toHaveLength(0)
			// Receipt written for the account.
			expect(lsMap.get(guestMergedReceiptKey('user-1'))).toBe('1')
		})

		it('drains the fully-migrated batch with a SINGLE persist (no O(n^2) write storm)', async () => {
			guestSeed = [makeFollow('a1'), makeFollow('a2'), makeFollow('a3')]
			sut = new FollowStore()

			await sut.migrateGuestFollows('user-1')

			// One persist for the batched drain rather than one write per item.
			// follow/setHype are guest-internal here, so the only persist on the
			// migration path is the batched removeGuestFollows.
			expect(saveFollows).toHaveBeenCalledOnce()
		})

		// @spec stories/merge-guest-data-on-signup "Guest hype merged from follow entries"
		// @spec stories/merge-guest-data-on-signup "Guest's chosen Nearby is kept as the fan's choice"
		it('sends SetHype for every level the guest set, including the default level', async () => {
			guestSeed = [
				makeFollow('a1', 'away'),
				makeFollow('a2', DEFAULT_HYPE, 'fan'),
				makeFollow('a3'),
			]
			sut = new FollowStore()

			await sut.migrateGuestFollows('user-1')

			expect(mockRpcClient.setHype.mock.calls).toEqual([
				['a1', 'away'],
				['a2', DEFAULT_HYPE],
			])
			// Each SetHype follows that artist's Follow.
			const order = (fn: ReturnType<typeof vi.fn>, id: string) =>
				fn.mock.invocationCallOrder[
					fn.mock.calls.findIndex(([artistId]) => artistId === id)
				]
			expect(order(mockRpcClient.setHype, 'a2')).toBeGreaterThan(
				order(mockRpcClient.follow, 'a2'),
			)
			expect(sut.guestFollows).toHaveLength(0)
		})

		// @spec stories/merge-guest-data-on-signup "Guest follow at the default level does not overwrite the account's level"
		it('sends no SetHype for a level the guest never set', async () => {
			guestSeed = [makeFollow('a1')]
			sut = new FollowStore()

			await sut.migrateGuestFollows('user-1')

			expect(mockRpcClient.follow).toHaveBeenCalledWith('a1')
			expect(mockRpcClient.setHype).not.toHaveBeenCalled()
		})

		it('migrates non-default hype only for successfully followed artists', async () => {
			guestSeed = [makeFollow('a1', 'away'), makeFollow('a2')]
			sut = new FollowStore()

			await sut.migrateGuestFollows('user-1')

			expect(mockRpcClient.setHype).toHaveBeenCalledOnce()
			expect(mockRpcClient.setHype).toHaveBeenCalledWith('a1', 'away')
		})

		// @spec stories/merge-guest-data-on-signup "Per-item drain for the follow queue"
		it('leaves only the failed item in the queue and DEFERS the receipt, then retries only that item', async () => {
			guestSeed = [makeFollow('a1'), makeFollow('a2'), makeFollow('a3')]
			sut = new FollowStore()
			mockRpcClient.follow.mockImplementation(async (id: string) => {
				if (id === 'a2') throw new Error('network')
			})

			await sut.migrateGuestFollows('user-1')

			// a1 and a3 drained, a2 failed → remains.
			expect(mockRpcClient.follow).toHaveBeenCalledTimes(3)
			expect(sut.guestFollows.map((f) => f.artist.id)).toEqual(['a2'])
			// No receipt: the next reconcile must retry the failed item.
			expect(lsMap.has(guestMergedReceiptKey('user-1'))).toBe(false)

			// The next pass (the next authenticated start) follows only the
			// failed artist and then writes the receipt.
			mockRpcClient.follow.mockClear()
			mockRpcClient.follow.mockImplementation(async () => undefined)
			await sut.migrateGuestFollows('user-1')

			expect(mockRpcClient.follow.mock.calls).toEqual([['a2']])
			expect(sut.guestFollows).toHaveLength(0)
			expect(lsMap.get(guestMergedReceiptKey('user-1'))).toBe('1')
		})

		// @spec stories/merge-guest-data-on-signup "Follow call fails during merge"
		it('continues after a failed Follow, logs it, and keeps only the failed artist', async () => {
			guestSeed = [makeFollow('a1'), makeFollow('a2'), makeFollow('a3', 'away')]
			sut = new FollowStore()
			mockRpcClient.follow.mockImplementation(async (id: string) => {
				if (id === 'a2') throw new Error('unavailable')
			})

			await sut.migrateGuestFollows('user-1')

			// Best-effort: the calls after the failed one still run.
			expect(mockRpcClient.follow.mock.calls.map(([id]) => id)).toEqual([
				'a1',
				'a2',
				'a3',
			])
			expect(mockRpcClient.setHype.mock.calls).toEqual([['a3', 'away']])
			// The failure is logged.
			expect(scopedLogger.warn).toHaveBeenCalledWith(
				'Failed to follow artist during migration',
				expect.objectContaining({ id: 'a2' }),
			)
			// Only the failed artist is left for boot reconciliation.
			expect(sut.guestFollows.map((f) => f.artist.id)).toEqual(['a2'])
			expect(lsMap.has(guestMergedReceiptKey('user-1'))).toBe(false)
		})

		// @spec stories/merge-guest-data-on-signup "Returning account already at 25"
		it('drops the guest artists the account refuses at its limit and says how many', async () => {
			guestSeed = Array.from({ length: 10 }, (_, i) => makeFollow(`g${i}`))
			sut = new FollowStore()
			// The LIVE HOUSE account follows 25: the 6th Follow onward is refused.
			let accepted = 0
			mockRpcClient.follow.mockImplementation(async () => {
				if (accepted >= 5) {
					throw new ConnectError('limit', Code.FailedPrecondition)
				}
				accepted++
			})

			await sut.migrateGuestFollows('user-1')

			expect(mockRpcClient.follow).toHaveBeenCalledTimes(10)
			expect(accepted).toBe(5)
			// The refused ones are gone from the guest data, never tried again.
			expect(sut.guestFollows).toHaveLength(0)
			expect(lsMap.get(guestMergedReceiptKey('user-1'))).toBe('1')
			const snack = mockEa.publish.mock.calls
				.map(([m]) => m)
				.find((m): m is Snack => m instanceof Snack)
			expect(snack?.message).toBe('followLimit.mergeDropped {"count":5}')
		})

		// @spec stories/merge-guest-data-on-signup "Daily cap during the merge"
		it('keeps the guest artists refused for the daily cap for a later start', async () => {
			guestSeed = Array.from({ length: 10 }, (_, i) => makeFollow(`g${i}`))
			sut = new FollowStore()
			// 45 new follows today: the 6th Follow onward hits the cap of 50.
			let accepted = 0
			mockRpcClient.follow.mockImplementation(async () => {
				if (accepted >= 5) throw new ConnectError('cap', Code.ResourceExhausted)
				accepted++
			})

			await sut.migrateGuestFollows('user-1')

			expect(accepted).toBe(5)
			expect(sut.guestFollows.map((f) => f.artist.id)).toEqual([
				'g5',
				'g6',
				'g7',
				'g8',
				'g9',
			])
			expect(lsMap.has(guestMergedReceiptKey('user-1'))).toBe(false)
			expect(mockEa.publish.mock.calls.some(([m]) => m instanceof Snack)).toBe(
				false,
			)
		})

		// @spec stories/merge-guest-data-on-signup "Hype merge failure is non-blocking"
		it('does NOT drain an item whose SetHype fails, and DEFERS the receipt', async () => {
			// a1 has a non-default hype; its Follow succeeds but SetHype throws.
			guestSeed = [
				makeFollow('a1', 'away'),
				makeFollow('a2'),
				makeFollow('a3', 'home'),
			]
			sut = new FollowStore()
			mockRpcClient.setHype.mockImplementation(async (id: string) => {
				if (id === 'a1') throw new Error('hype rpc failed')
			})

			await sut.migrateGuestFollows('user-1')

			// The hype calls after the failed one still run, and the failure is
			// logged.
			expect(mockRpcClient.setHype.mock.calls).toEqual([
				['a1', 'away'],
				['a3', 'home'],
			])
			expect(scopedLogger.warn).toHaveBeenCalledWith(
				'Failed to set hype during migration',
				expect.objectContaining({ artistId: 'a1' }),
			)

			// a1 Follow succeeded but its hype did not migrate → keep it for retry
			// so the non-default hype is not lost; a2 (default hype) drains.
			expect(sut.guestFollows.map((f) => f.artist.id)).toEqual(['a1'])
			// Receipt deferred so reconcile re-issues SetHype for a1.
			expect(lsMap.has(guestMergedReceiptKey('user-1'))).toBe(false)
		})

		it('writes the receipt even when the guest queue is empty', async () => {
			guestSeed = []
			sut = new FollowStore()

			await sut.migrateGuestFollows('user-1')

			expect(mockRpcClient.follow).not.toHaveBeenCalled()
			expect(lsMap.get(guestMergedReceiptKey('user-1'))).toBe('1')
		})

		it('is triggered by the GuestMigrationRequested event subscription', async () => {
			const migrateSpy = vi
				.spyOn(sut, 'migrateGuestFollows')
				.mockResolvedValue()

			await fireMigrationRequested('user-evt')

			expect(migrateSpy).toHaveBeenCalledWith('user-evt')
		})

		it('does not double-migrate: a second pass with an empty queue re-asserts the receipt only', async () => {
			guestSeed = [makeFollow('a1')]
			sut = new FollowStore()
			await sut.migrateGuestFollows('user-1')
			expect(mockRpcClient.follow).toHaveBeenCalledTimes(1)

			// Queue already drained → second pass issues no new Follow calls.
			await sut.migrateGuestFollows('user-1')
			expect(mockRpcClient.follow).toHaveBeenCalledTimes(1)
			expect(lsMap.get(guestMergedReceiptKey('user-1'))).toBe('1')
		})
	})

	describe('SignedOut → self-clear + cache eviction', () => {
		it('keeps the guest follows of a User that was never loaded', async () => {
			mockAuth.isAuthenticated = false
			guestSeed = [makeFollow('a1')]
			sut = new FollowStore()

			subscriptions.get(SignedOut)?.(new SignedOut('signed_out'))

			expect(sut.guestFollows).toHaveLength(1)
		})

		it('clears them at an account switch even so', async () => {
			mockAuth.isAuthenticated = false
			guestSeed = [makeFollow('a1')]
			sut = new FollowStore()

			subscriptions.get(SignedOut)?.(new SignedOut('account_switch'))

			expect(sut.guestFollows).toHaveLength(0)
		})

		it('clears the guest follow queue and evicts the projection', async () => {
			lsMap.set('guest.accountLoaded', '1')
			mockAuth.isAuthenticated = false
			guestSeed = [makeFollow('a1')]
			sut = new FollowStore()
			await sut.listFollowed()

			const handler = subscriptions.get(SignedOut)
			handler?.(new SignedOut('signed_out'))

			expect(sut.guestFollows).toHaveLength(0)
			expect(sut.followedArtists).toEqual([])
		})

		// @spec components/infrastructure/fan/web/route/discovery "Seeds come from the follows kept on the device"
		it('forgets the kept follow list', async () => {
			mockRpcClient.list.mockResolvedValueOnce([
				makeFollowedArtist('a1', 'Artist One'),
			])
			await sut.listFollowed()

			subscriptions.get(SignedOut)?.(new SignedOut('signed_out'))

			expect(sut.keptFollowedArtists()).toEqual([])
		})

		it('clears the guest-merge receipts so a fresh post-sign-out guest session can migrate again', () => {
			// Two accounts previously migrated in this browser.
			lsMap.set(guestMergedReceiptKey('user-1'), '1')
			lsMap.set(guestMergedReceiptKey('user-2'), '1')

			const handler = subscriptions.get(SignedOut)
			handler?.(new SignedOut('signed_out'))

			expect(mockStorage.removeByPrefix).toHaveBeenCalledOnce()
			expect(sut.hasReceipt('user-1')).toBe(false)
			expect(sut.hasReceipt('user-2')).toBe(false)
		})

		it('leaves the kept referral code on the device', () => {
			// A referral link's code is not account data: it stays across
			// sign-out until it expires (OpenSpec `referral-attribution`, D7).
			const kept = JSON.stringify({
				code: 'member-a',
				seriesId: 's1',
				expireTime: Date.now() + 1000,
			})
			lsMap.set('referral', kept)

			const handler = subscriptions.get(SignedOut)
			handler?.(new SignedOut('signed_out'))

			expect(lsMap.get('referral')).toBe(kept)
		})

		it('clear() is idempotent and evicts the projection', async () => {
			await show(makeArtist('a1', 'Artist a1'))
			sut.clear()
			sut.clear()
			expect(sut.guestFollows).toHaveLength(0)
			expect(sut.followedArtists).toEqual([])
		})
	})

	describe('hasReceipt', () => {
		it('reflects the persisted per-account receipt key', () => {
			expect(sut.hasReceipt('user-1')).toBe(false)
			lsMap.set(guestMergedReceiptKey('user-1'), '1')
			expect(sut.hasReceipt('user-1')).toBe(true)
		})
	})

	// liverty-music/frontend#1448: every order in which a list read, the fan's
	// choices and the merge of guest follows can overlap.
	describe('a list read that overlaps with the fan’s choices', () => {
		/** The account's follows as `FollowService.List` answers them. */
		const answer = (...follows: [id: string, hype?: Hype][]) =>
			follows.map(([id, hype = 'home']) => makeFollow(id, hype))
		const shownIds = () => sut.followedArtists.map((a) => a.id)

		/** Shows the account's follows before the test starts. */
		async function follows(...list: [id: string, hype?: Hype][]) {
			mockRpcClient.list.mockResolvedValueOnce(answer(...list))
			await sut.listFollowed()
		}

		/** Holds back the next answer of a call; `answer` or `refuse` ends it. */
		function hold(call: ReturnType<typeof vi.fn>) {
			const { promise, resolve, reject } = Promise.withResolvers<unknown>()
			call.mockImplementationOnce(() => promise)
			return { answer: resolve, refuse: () => reject(new Error('unavailable')) }
		}

		// @spec stories/follow-an-artist "List arrives while a follow is being saved"
		it('case 1: keeps a follow being saved when a list without it arrives', async () => {
			const follow = hold(mockRpcClient.follow)
			const followed = sut.follow(makeArtist('yorushika', 'ヨルシカ'))
			await vi.waitFor(() => expect(mockRpcClient.follow).toHaveBeenCalled())

			await follows(['vaundy'])
			expect(shownIds()).toEqual(['vaundy', 'yorushika'])

			follow.answer(undefined)
			await followed
			expect(shownIds()).toEqual(['vaundy', 'yorushika'])
		})

		// @spec stories/follow-an-artist "List from before an unfollow arrives after it"
		it('case 2: a list from before an unfollow does not bring the artist back', async () => {
			await follows(['vaundy'], ['ado'])
			const list = hold(mockRpcClient.list)
			const read = sut.listFollowed()

			await sut.unfollow('vaundy')
			list.answer(answer(['vaundy'], ['ado'], ['yoasobi']))
			await read

			expect(shownIds()).toEqual(['ado', 'yoasobi'])
			expect(sut.keptFollowedArtists().map((a) => a.id)).toEqual([
				'ado',
				'yoasobi',
			])
		})

		it('keeps only saved follows on the device, not a choice that may be refused', async () => {
			await follows(['vaundy'])
			const follow = hold(mockRpcClient.follow)
			const unfollow = hold(mockRpcClient.unfollow)
			const followed = sut.follow(makeArtist('yorushika', 'Yorushika'))
			await vi.waitFor(() => expect(mockRpcClient.follow).toHaveBeenCalled())
			const unfollowed = sut.unfollow('vaundy')
			mockRpcClient.list.mockResolvedValueOnce(answer(['vaundy']))
			await sut.listFollowed()

			follow.refuse()
			unfollow.refuse()
			await expect(followed).rejects.toThrow('unavailable')
			await expect(unfollowed).rejects.toThrow('unavailable')

			expect(sut.keptFollowedArtists().map((a) => a.id)).toEqual(['vaundy'])
		})

		it('keeps a follow saved after the last list, and nothing before the first one', async () => {
			const kept = () => sut.keptFollowedArtists().map((a) => a.id)
			await follows(['vaundy'])
			await sut.follow(makeArtist('yorushika', 'Yorushika'))
			await sut.unfollow('vaundy')
			expect(kept()).toEqual(['yorushika'])

			// The next start: the whole list is not known yet.
			sut = new FollowStore()
			await sut.follow(makeArtist('ado', 'Ado'))
			expect(kept()).toEqual(['yorushika'])
		})

		// @spec stories/set-hype-for-an-artist "List from before the save arrives after it"
		it('case 2: a list from before a saved level does not bring the old one back', async () => {
			await follows(['yorushika', 'home'])
			const list = hold(mockRpcClient.list)
			const read = sut.listFollowed()

			await sut.setHype('yorushika', 'away')
			list.answer(answer(['yorushika', 'home']))
			await read

			expect(sut.hypeByArtist.get('yorushika')).toBe('away')
		})

		// @spec stories/follow-an-artist "An earlier list arrives last"
		it('case 2: the later of two reads stays when the earlier one arrives last', async () => {
			const first = hold(mockRpcClient.list)
			const second = hold(mockRpcClient.list)
			const reads = [sut.listFollowed(), sut.listFollowed()]

			second.answer(answer(['ado']))
			await reads[1]
			first.answer(answer(['vaundy']))
			await reads[0]

			expect(shownIds()).toEqual(['ado'])
		})

		// @spec stories/follow-an-artist "List arrives between the two attempts of an unfollow"
		it('case 3: keeps an unfollow through a list that arrives between its two attempts', async () => {
			await follows(['vaundy'], ['ado'])
			const first = hold(mockRpcClient.unfollow)
			const second = hold(mockRpcClient.unfollow)
			const unfollowed = sut.unfollow('vaundy', { secondAttempt: true })

			first.refuse()
			await vi.waitFor(() =>
				expect(mockRpcClient.unfollow).toHaveBeenCalledTimes(2),
			)
			expect(shownIds()).toEqual(['ado'])
			await follows(['vaundy'], ['ado'])
			expect(shownIds()).toEqual(['ado'])

			second.answer(undefined)
			await unfollowed
			expect(shownIds()).toEqual(['ado'])
		})

		it('case 3: keeps a level being saved when a list with the old one arrives', async () => {
			await follows(['yorushika', 'home'])
			const save = hold(mockRpcClient.setHype)
			const saved = sut.setHype('yorushika', 'away')

			await follows(['yorushika', 'home'])
			expect(sut.hypeByArtist.get('yorushika')).toBe('away')

			save.answer(undefined)
			await saved
			expect(sut.hypeByArtist.get('yorushika')).toBe('away')
		})

		// @spec stories/follow-an-artist "List arrives after sign-out"
		it('case 4: a list that arrives after sign-out is neither shown nor kept', async () => {
			const list = hold(mockRpcClient.list)
			const read = sut.listFollowed()

			subscriptions.get(SignedOut)?.(new SignedOut('signed_out'))
			list.answer(answer(['vaundy']))
			await read

			expect(shownIds()).toEqual([])
			expect(sut.hypeByArtist.size).toBe(0)
			expect(sut.keptFollowedArtists()).toEqual([])
		})

		// @spec stories/follow-an-artist "First of two follows fails"
		it('case 6: a refused follow takes back only itself', async () => {
			const ado = hold(mockRpcClient.follow)
			const first = sut.follow(makeArtist('ado', 'Ado'))
			const second = sut.follow(makeArtist('yoasobi', 'YOASOBI'))
			await vi.waitFor(() =>
				expect(mockRpcClient.follow).toHaveBeenCalledTimes(2),
			)

			ado.refuse()
			await expect(first).rejects.toThrow('unavailable')
			await second

			expect(shownIds()).toEqual(['yoasobi'])
		})
	})

	describe('guest follows waiting while the fan is signed in', () => {
		const FAN = 'user-1'

		/** Signs in with guest follows on the device. */
		function signInWith(...queue: GuestFollowedArtist[]) {
			guestSeed = queue
			sut = new FollowStore()
		}

		/** A merge that followed the artist but could not set the guest's level. */
		async function leaveLevelUnmerged() {
			signInWith(makeFollow('vaundy', 'away'))
			mockRpcClient.setHype.mockRejectedValueOnce(new Error('unavailable'))
			await sut.migrateGuestFollows(FAN)
			expect(sut.guestFollows).toHaveLength(1)
			vi.clearAllMocks()
		}

		/** The next start of the app: a new store on what the device keeps. */
		async function startAgain() {
			vi.clearAllMocks()
			sut = new FollowStore()
			await sut.migrateGuestFollows(FAN)
		}

		// @spec stories/merge-guest-data-on-signup "Unfollowed artist is not merged again"
		it('case 5: does not follow an artist again that the fan unfollowed', async () => {
			await leaveLevelUnmerged()

			await sut.unfollow('vaundy')
			await startAgain()

			expect(mockRpcClient.follow).not.toHaveBeenCalled()
			expect(mockRpcClient.setHype).not.toHaveBeenCalled()
		})

		// @spec stories/merge-guest-data-on-signup "Newer level is not overwritten"
		it('does not overwrite a level the fan set after the merge', async () => {
			await leaveLevelUnmerged()

			await sut.setHype('vaundy', 'home')
			await startAgain()

			expect(mockRpcClient.follow).not.toHaveBeenCalled()
			expect(mockRpcClient.setHype).not.toHaveBeenCalled()
		})

		// @spec stories/merge-guest-data-on-signup "Unfollow while the merge runs"
		it('skips an artist the fan unfollows before the merge reaches it', async () => {
			signInWith(makeFollow('ado'), makeFollow('vaundy', 'away'))
			const { promise, resolve } = Promise.withResolvers<undefined>()
			mockRpcClient.follow.mockImplementationOnce(() => promise)
			const merge = sut.migrateGuestFollows(FAN)

			await sut.unfollow('vaundy')
			resolve(undefined)
			await merge

			expect(mockRpcClient.follow.mock.calls).toEqual([['ado']])
			expect(mockRpcClient.setHype).not.toHaveBeenCalled()
			expect(sut.followedIds.has('vaundy')).toBe(false)
		})

		it('skips an artist whose unfollow is being saved when the merge reaches it', async () => {
			signInWith(makeFollow('vaundy', 'away'))
			const { promise, resolve } = Promise.withResolvers<undefined>()
			mockRpcClient.unfollow.mockImplementationOnce(() => promise)
			const unfollowed = sut.unfollow('vaundy')
			const merge = sut.migrateGuestFollows(FAN)

			resolve(undefined)
			await Promise.all([unfollowed, merge])

			expect(mockRpcClient.follow).not.toHaveBeenCalled()
			expect(mockRpcClient.setHype).not.toHaveBeenCalled()
			expect(sut.followedIds.has('vaundy')).toBe(false)
		})

		// @spec stories/merge-guest-data-on-signup "List read before the merge finished"
		it('shows the merged artists after a list read before them, without another read', async () => {
			signInWith(
				makeFollow('a1', 'away'),
				...['a2', 'a3', 'a4', 'a5'].map((id) => makeFollow(id)),
			)
			const { promise, resolve } = Promise.withResolvers<undefined>()
			mockRpcClient.follow.mockImplementationOnce(() => promise)
			const merge = sut.migrateGuestFollows(FAN)

			await sut.listFollowed()
			resolve(undefined)
			await merge

			expect(sut.followedArtists.map((a) => a.id)).toEqual([
				'a1',
				'a2',
				'a3',
				'a4',
				'a5',
			])
			expect(sut.hypeByArtist.get('a1')).toBe('away')
			expect(mockRpcClient.list).toHaveBeenCalledOnce()
		})

		// @spec stories/merge-guest-data-on-signup "Sign-out in the middle of the merge"
		it('sends nothing more and writes no receipt once the fan signed out', async () => {
			signInWith(...['a1', 'a2', 'a3', 'a4', 'a5'].map((id) => makeFollow(id)))
			mockRpcClient.follow.mockImplementation(async (id: string) => {
				if (id === 'a2')
					subscriptions.get(SignedOut)?.(new SignedOut('signed_out'))
				return undefined
			})

			await sut.migrateGuestFollows(FAN)

			expect(mockRpcClient.follow.mock.calls).toEqual([['a1'], ['a2']])
			expect(lsMap.has(guestMergedReceiptKey(FAN))).toBe(false)
			expect(sut.followedArtists).toEqual([])
		})
	})

	describe('choices about one artist', () => {
		async function follows(id: string, hype: Hype) {
			mockRpcClient.list.mockResolvedValueOnce([makeFollow(id, hype)])
			await sut.listFollowed()
		}

		// @spec stories/follow-an-artist "Unfollow right after a follow"
		it('sends an unfollow only after the follow before it was answered', async () => {
			const { promise, resolve } = Promise.withResolvers<undefined>()
			mockRpcClient.follow.mockImplementationOnce(() => promise)
			const followed = sut.follow(makeArtist('ado', 'Ado'))
			await vi.waitFor(() => expect(mockRpcClient.follow).toHaveBeenCalled())

			const unfollowed = sut.unfollow('ado')
			await Promise.resolve()
			expect(sut.followedIds.has('ado')).toBe(false)
			expect(mockRpcClient.unfollow).not.toHaveBeenCalled()

			resolve(undefined)
			await Promise.all([followed, unfollowed])
			expect(mockRpcClient.unfollow).toHaveBeenCalledOnce()
			expect(sut.followedIds.has('ado')).toBe(false)
		})

		// @spec stories/follow-an-artist "Followed again before the second attempt"
		it('sends no second attempt of an unfollow once the fan followed again', async () => {
			await follows('vaundy', 'home')
			const { promise, reject } = Promise.withResolvers<undefined>()
			mockRpcClient.unfollow.mockImplementationOnce(() => promise)
			const unfollowed = sut.unfollow('vaundy', { secondAttempt: true })
			const followed = sut.follow(makeArtist('vaundy', 'Vaundy'))

			reject(new Error('unavailable'))

			expect(await unfollowed).toBe('superseded')
			expect(await followed).toBe('saved')
			expect(mockRpcClient.unfollow).toHaveBeenCalledOnce()
			expect(sut.followedIds.has('vaundy')).toBe(true)
			expect(sut.hypeByArtist.get('vaundy')).toBe('home')
		})

		// @spec stories/follow-an-artist "Follow refused after a level was picked"
		it('reports a refused follow although a level was picked on it, and drops the level', async () => {
			const { promise, reject } = Promise.withResolvers<undefined>()
			mockRpcClient.follow.mockImplementationOnce(() => promise)
			const followed = sut.follow(makeArtist('ado', 'Ado'))
			await vi.waitFor(() => expect(mockRpcClient.follow).toHaveBeenCalled())
			const away = sut.setHype('ado', 'away', { secondAttempt: true })
			expect(sut.hypeByArtist.get('ado')).toBe('away')

			reject(new ConnectError('at the limit', Code.FailedPrecondition))

			await expect(followed).rejects.toBeInstanceOf(FollowLimitReachedError)
			expect(await away).toBe('superseded')
			expect(mockRpcClient.setHype).not.toHaveBeenCalled()
			expect(sut.followedIds.has('ado')).toBe(false)
		})

		// @spec stories/set-hype-for-an-artist "Another level while the first is being saved"
		it('sends a later level only after the earlier one was answered', async () => {
			await follows('ado', 'home')
			const { promise, resolve } = Promise.withResolvers<undefined>()
			mockRpcClient.setHype.mockImplementationOnce(() => promise)
			const away = sut.setHype('ado', 'away')
			const nearby = sut.setHype('ado', 'nearby')
			await Promise.resolve()

			expect(mockRpcClient.setHype.mock.calls).toEqual([['ado', 'away']])
			resolve(undefined)
			await Promise.all([away, nearby])

			expect(mockRpcClient.setHype.mock.calls).toEqual([
				['ado', 'away'],
				['ado', 'nearby'],
			])
			expect(sut.hypeByArtist.get('ado')).toBe('nearby')
		})
	})

	it('ends at what the server holds, whatever the order of the answers', async () => {
		const ids = ['ado', 'vaundy', 'yorushika']
		const levels: Hype[] = ['watch', 'home', 'nearby', 'away']
		for (let seed = 1; seed <= 100; seed++) {
			const random = seededRandom(seed)
			const pick = <T>(list: readonly T[]) =>
				list[Math.floor(random() * list.length)]
			const network = new SimulatedServer(random)
			const refuseSome = () => {
				if (random() < 0.3) throw new Error('unavailable')
			}
			let account = new Map<string, Hype>()
			mockRpcClient.follow.mockImplementation((id) => {
				const to = account
				return network.call(() => {
					refuseSome()
					if (!to.has(id)) to.set(id, DEFAULT_HYPE)
					return undefined
				})
			})
			mockRpcClient.unfollow.mockImplementation((id) => {
				const to = account
				return network.call(() => {
					refuseSome()
					to.delete(id)
					return undefined
				})
			})
			mockRpcClient.setHype.mockImplementation((id, hype) => {
				const to = account
				return network.call(() => {
					refuseSome()
					if (!to.has(id)) throw new Error('not followed')
					to.set(id, hype)
					return undefined
				})
			})
			const answerList = (refuse: () => void) => {
				const from = account
				return network.call(() => {
					refuse()
					return [...from].map(([id, hype]) => ({
						artist: makeArtist(id, id),
						hype,
						hypeSetBy: 'default' as const,
					}))
				})
			}
			const signIn = () => {
				mockAuth.isAuthenticated = true
				account = new Map([
					['ado', 'home'],
					['vaundy', 'watch'],
				])
				// Without one answered list the store cannot know the account.
				mockRpcClient.list.mockImplementationOnce(() => answerList(() => {}))
				void sut.listFollowed()
			}
			mockRpcClient.list.mockImplementation(() => answerList(refuseSome))
			subscriptions.get(SignedOut)?.(new SignedOut('signed_out'))
			signIn()

			for (let i = 0; i < 60; i++) {
				const move = random()
				const id = pick(ids)
				const options = { secondAttempt: random() < 0.5 }
				const ignore = () => {}
				if (move < 0.1) void sut.listFollowed().catch(ignore)
				else if (move < 0.2) {
					void sut.follow(makeArtist(id, id)).catch(ignore)
				} else if (move < 0.3) void sut.unfollow(id, options).catch(ignore)
				else if (move < 0.45) {
					void sut.setHype(id, pick(levels), options).catch(ignore)
				} else if (move < 0.47) {
					mockAuth.isAuthenticated = false
					subscriptions.get(SignedOut)?.(new SignedOut('signed_out'))
					expect(sut.followedArtists).toEqual([])
					signIn()
				} else await network.step()
			}
			do await reactions()
			while (await network.step())

			const onServer = [...account].toSorted()
			expect([...sut.hypeByArtist].toSorted(), `seed ${seed}`).toEqual(onServer)
			const followedOnServer = onServer.map(([id]) => id)
			for (const artists of [sut.followedArtists, sut.keptFollowedArtists()]) {
				expect(artists.map((a) => a.id).toSorted(), `seed ${seed}`).toEqual(
					followedOnServer,
				)
			}
		}
	})
})

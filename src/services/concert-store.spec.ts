import { EventSchema } from '@buf/liverty-music_schema.bufbuild_es/liverty_music/entity/v1/event_pb.js'
import { create } from '@bufbuild/protobuf'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type {
	ProximityGroup,
	ResolvedConcert,
} from '../adapter/rpc/client/concert-client'

// ── Mocks ──────────────────────────────────────────────────────────────────

const mockLogger = {
	scopeTo: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }),
}
const mockAuth = { isAuthenticated: true }
// Captures the SignedOut handler the store subscribes in its constructor.
let homeChangedHandler: (() => void) | undefined
let signedOutHandler: (() => void) | undefined
const mockEa = {
	subscribe: vi.fn((event: { name?: string }, handler: () => void) => {
		// Keep the handler of each event the store subscribes.
		if (event?.name === 'SignedOut') signedOutHandler = handler
		if (event?.name === 'HomeChanged') homeChangedHandler = handler
		return { dispose: vi.fn() }
	}),
}
const mockRpcClient = {
	listFollowed: vi.fn(async (): Promise<ProximityGroup[]> => []),
	listByArtist: vi.fn(),
	listByArtists: vi.fn(async (): Promise<ProximityGroup[]> => []),
}

// Guest path reads follows/home from the storage adapter and maps the home code.
const guestFollows = vi.fn(() => [{ artist: { id: 'a1' } }])
const guestHome = vi.fn((): string | null => 'JP-13')
vi.mock('../adapter/storage/guest-storage', () => ({
	loadFollows: () => guestFollows(),
	loadHome: () => guestHome(),
}))
vi.mock('../constants/iso3166', () => ({
	codeToHome: () => ({ countryCode: 'JP', level1: 'JP-13' }),
}))

vi.mock('aurelia', async (importOriginal) => {
	const actual = await importOriginal<typeof import('aurelia')>()
	return {
		...actual,
		resolve: vi.fn((token: unknown) => {
			const map: Record<string, unknown> = {
				ILogger: mockLogger,
				IAuthService: mockAuth,
				IConcertRpcClient: mockRpcClient,
				IEventAggregator: mockEa,
			}
			const tokenAny = token as { friendlyName?: string }
			return map[tokenAny.friendlyName ?? ''] ?? {}
		}),
		observable: actual.observable,
	}
})

import { ConcertStore } from './concert-store'

function makeGroups(count: number): ProximityGroup[] {
	return Array.from({ length: count }, (_, _i) => ({
		date: undefined,
		home: [],
		nearby: [],
		away: [],
	})) as unknown as ProximityGroup[]
}

function groupOn(year: number, month: number, day: number): ProximityGroup {
	return {
		date: { value: { year, month, day } },
		home: [],
		nearby: [],
		away: [],
	} as unknown as ProximityGroup
}

describe('ConcertStore', () => {
	let sut: ConcertStore

	beforeEach(() => {
		vi.clearAllMocks()
		mockAuth.isAuthenticated = true
		sut = new ConcertStore()
	})

	// Restore spies (including the Date.now spy used by the TTL-expiry
	// test) in afterEach so an assertion failure in a test body cannot
	// leak the spy onto subsequent tests. A failed expect() inside the
	// body would otherwise leave Date.now permanently frozen at the
	// spied future timestamp.
	afterEach(() => {
		vi.restoreAllMocks()
	})

	describe('listFollowed — caching', () => {
		// @spec components/infrastructure/fan/web/route/timetable "Returning within 24 hours"
		it('returns cached result on second call without issuing RPC', async () => {
			const groups = makeGroups(2)
			mockRpcClient.listFollowed.mockResolvedValueOnce(groups)

			await sut.listFollowed()
			const result = await sut.listFollowed()

			expect(mockRpcClient.listFollowed).toHaveBeenCalledTimes(1)
			expect(result).toEqual(groups)
		})

		it('issues RPC on first call (cache miss) and stores result', async () => {
			const groups = makeGroups(3)
			mockRpcClient.listFollowed.mockResolvedValueOnce(groups)

			const result = await sut.listFollowed()

			expect(mockRpcClient.listFollowed).toHaveBeenCalledTimes(1)
			expect(result).toEqual(groups)
		})

		// @spec components/infrastructure/fan/web/route/timetable "After 24 hours"
		it('serves the stale value then revalidates in the background after TTL expiry', async () => {
			const first = makeGroups(1)
			const second = makeGroups(2)
			mockRpcClient.listFollowed
				.mockResolvedValueOnce(first)
				.mockResolvedValueOnce(second)

			await sut.listFollowed()

			// Advance time past the 24h stale window.
			vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 25 * 60 * 60 * 1000)

			// Stale-while-revalidate: the stale value is served immediately while a
			// background refresh is issued.
			const served = await sut.listFollowed()
			expect(served).toEqual(first)

			// The background revalidation runs and stores the fresh value.
			await vi.waitFor(() =>
				expect(mockRpcClient.listFollowed).toHaveBeenCalledTimes(2),
			)
			const refreshed = await sut.listFollowed()
			expect(refreshed).toEqual(second)
		})

		it('caches per `from` — a different date window issues a fresh RPC', async () => {
			const today = { year: 2026, month: 8, day: 15 }
			const past = { year: 2026, month: 1, day: 1 }
			const todayGroups = makeGroups(1)
			const pastGroups = makeGroups(2)
			mockRpcClient.listFollowed
				.mockResolvedValueOnce(todayGroups)
				.mockResolvedValueOnce(pastGroups)

			// First window (today) caches; a repeat read hits the cache.
			await sut.listFollowed(today)
			await sut.listFollowed(today)
			expect(mockRpcClient.listFollowed).toHaveBeenCalledTimes(1)

			// A different window (past) is a distinct key → a fresh RPC.
			const pastResult = await sut.listFollowed(past)
			expect(mockRpcClient.listFollowed).toHaveBeenCalledTimes(2)
			expect(pastResult).toEqual(pastGroups)

			// Switching back to the first window serves its cached value (no RPC).
			const backToToday = await sut.listFollowed(today)
			expect(mockRpcClient.listFollowed).toHaveBeenCalledTimes(2)
			expect(backToToday).toEqual(todayGroups)
		})

		it('invalidateFollowerCache clears every `from` window', async () => {
			const today = { year: 2026, month: 8, day: 15 }
			const past = { year: 2026, month: 1, day: 1 }
			mockRpcClient.listFollowed.mockResolvedValue(makeGroups(1))

			await sut.listFollowed(today)
			await sut.listFollowed(past)
			expect(mockRpcClient.listFollowed).toHaveBeenCalledTimes(2)

			// A follow-set change invalidates all windows, so both re-fetch.
			sut.invalidateFollowerCache()
			await sut.listFollowed(today)
			await sut.listFollowed(past)
			expect(mockRpcClient.listFollowed).toHaveBeenCalledTimes(4)
		})
	})

	describe('guest proximity — resume revalidation', () => {
		it('force-refreshes the guest proximity list even within the stale window', async () => {
			mockAuth.isAuthenticated = false
			mockRpcClient.listByArtists
				.mockResolvedValueOnce(makeGroups(1))
				.mockResolvedValueOnce(makeGroups(2))

			// Guest read caches the proximity list.
			await sut.listFollowed()
			expect(mockRpcClient.listByArtists).toHaveBeenCalledTimes(1)

			// Resume: revalidateFollower must FORCE a refresh (not serve the
			// still-fresh cache), so a second RPC is issued.
			const fresh = await sut.revalidateFollower()

			expect(mockRpcClient.listByArtists).toHaveBeenCalledTimes(2)
			expect(fresh).toEqual(makeGroups(2))
		})

		// @spec components/infrastructure/fan/web/route/timetable "Guest timetable hides past concerts"
		// @spec components/infrastructure/fan/web/route/timetable "Guest looks back"
		it('drops guest concert dates before `from`, like the signed-in list', async () => {
			mockAuth.isAuthenticated = false
			mockRpcClient.listByArtists.mockResolvedValue([
				groupOn(2026, 3, 1),
				groupOn(2026, 11, 24),
				groupOn(2026, 11, 25),
				groupOn(2027, 1, 2),
			])

			const result = await sut.listFollowed({ year: 2026, month: 11, day: 25 })

			expect(result.map((g) => g.date?.value?.day)).toEqual([25, 2])
			// The cached RPC result is untouched, so a look-back `from` sees it all.
			const all = await sut.listFollowed({ year: 2026, month: 1, day: 1 })
			expect(all).toHaveLength(4)
			expect(mockRpcClient.listByArtists).toHaveBeenCalledTimes(1)
		})

		it('keeps a dated group with no concerts out of the default guest view', async () => {
			mockAuth.isAuthenticated = false
			mockRpcClient.listByArtists.mockResolvedValue([groupOn(2099, 1, 2)])

			expect(await sut.listFollowed()).toHaveLength(0)
		})

		// @spec components/infrastructure/fan/web/route/timetable "Concert abroad still today at its venue"
		// @spec components/infrastructure/fan/web/route/timetable "Guest's concert abroad still today at its venue"
		it('keeps a London concert of 14 March while it is still 14 March there', async () => {
			// 08:00 on 15 March in Japan is 23:00 on 14 March in London.
			vi.useFakeTimers({ toFake: ['Date'] })
			vi.setSystemTime(new Date('2027-03-14T23:00:00Z'))
			try {
				const concertAt = (day: number, zone: string) => ({
					event: {
						localDate: { value: { year: 2027, month: 3, day } },
						venue: { timeZone: { value: zone } },
					},
				})
				const group = (day: number, zone: string) =>
					({
						date: { value: { year: 2027, month: 3, day } },
						home: [],
						nearby: [],
						away: [concertAt(day, zone)],
					}) as unknown as ProximityGroup
				mockAuth.isAuthenticated = false
				mockRpcClient.listByArtists.mockResolvedValue([
					group(13, 'Europe/London'),
					group(14, 'Europe/London'),
					group(14, 'Asia/Tokyo'),
				])

				const result = await sut.listFollowed()

				expect(
					result.map((g) => g.away[0].event.venue?.timeZone?.value),
				).toEqual(['Europe/London'])
				expect(result[0].date?.value?.day).toBe(14)
			} finally {
				vi.useRealTimers()
			}
		})

		it('drops a concert that ended since the signed-in default view was cached', async () => {
			vi.useFakeTimers({ toFake: ['Date'] })
			vi.setSystemTime(new Date('2027-03-14T03:00:00Z'))
			try {
				mockRpcClient.listFollowed.mockResolvedValue([
					{
						date: { value: { year: 2027, month: 3, day: 14 } },
						home: [
							{
								event: {
									localDate: { value: { year: 2027, month: 3, day: 14 } },
									venue: { timeZone: { value: 'Asia/Tokyo' } },
								},
							},
						],
						nearby: [],
						away: [],
					} as unknown as ProximityGroup,
				])
				expect(await sut.listFollowed()).toHaveLength(1)

				// The next day in Japan, served from the same cached list.
				vi.setSystemTime(new Date('2027-03-14T16:00:00Z'))

				expect(await sut.listFollowed()).toHaveLength(0)
				expect(mockRpcClient.listFollowed).toHaveBeenCalledTimes(1)
			} finally {
				vi.useRealTimers()
			}
		})

		// @spec components/infrastructure/fan/web/route/timetable "Guest resume refresh keeps the cut"
		it('applies `from` to the guest list on resume revalidation too', async () => {
			mockAuth.isAuthenticated = false
			mockRpcClient.listByArtists.mockResolvedValue([
				groupOn(2026, 3, 1),
				groupOn(2027, 1, 2),
			])

			const fresh = await sut.revalidateFollower({
				year: 2026,
				month: 11,
				day: 25,
			})

			expect(fresh).toHaveLength(1)
		})

		it('revalidateFollower returns [] for a guest with no follows/home', async () => {
			mockAuth.isAuthenticated = false
			guestHome.mockReturnValueOnce(null)

			const result = await sut.revalidateFollower()

			expect(result).toEqual([])
			expect(mockRpcClient.listByArtists).not.toHaveBeenCalled()
		})
	})

	describe('invalidateFollowerCache', () => {
		// @spec components/infrastructure/fan/web/route/timetable "After a follow or a hype change"
		it('causes next listFollowed() call to issue RPC', async () => {
			mockRpcClient.listFollowed.mockResolvedValue(makeGroups(1))

			await sut.listFollowed()
			sut.invalidateFollowerCache()
			await sut.listFollowed()

			expect(mockRpcClient.listFollowed).toHaveBeenCalledTimes(2)
		})

		it('discards in-flight RPC result if invalidated before it resolves', async () => {
			// Reproduce the in-flight repopulation race: an RPC is fired,
			// invalidateFollowerCache() runs while it's in flight, then the
			// RPC settles. The settled result MUST NOT silently repopulate
			// the cache, otherwise a follow-action's intentional invalidation
			// would be undone for up to 24h.
			let releaseFirst: (groups: ProximityGroup[]) => void = () => {}
			const firstRpc = new Promise<ProximityGroup[]>((resolve) => {
				releaseFirst = resolve
			})
			const second = makeGroups(2)
			mockRpcClient.listFollowed
				.mockReturnValueOnce(firstRpc)
				.mockResolvedValueOnce(second)

			const firstCallPromise = sut.listFollowed()
			sut.invalidateFollowerCache()
			releaseFirst(makeGroups(1))
			await firstCallPromise

			// Next call MUST hit the RPC again — cache should be empty
			// because invalidation fenced the stale write.
			const result = await sut.listFollowed()
			expect(mockRpcClient.listFollowed).toHaveBeenCalledTimes(2)
			expect(result).toEqual(second)
		})
	})

	describe('listFollowed — concurrent-call dedup', () => {
		it('coalesces two simultaneous signal-less callers onto one RPC', async () => {
			const groups = makeGroups(1)
			mockRpcClient.listFollowed.mockResolvedValueOnce(groups)

			const [a, b] = await Promise.all([sut.listFollowed(), sut.listFollowed()])

			expect(mockRpcClient.listFollowed).toHaveBeenCalledTimes(1)
			expect(a).toEqual(groups)
			expect(b).toEqual(groups)
		})

		it('does NOT dedup when callers provide AbortSignal (per-caller cancellation must be honored)', async () => {
			const groups = makeGroups(1)
			mockRpcClient.listFollowed.mockResolvedValue(groups)

			const ctrlA = new AbortController()
			const ctrlB = new AbortController()
			await Promise.all([
				sut.listFollowed(undefined, ctrlA.signal),
				sut.listFollowed(undefined, ctrlB.signal),
			])

			expect(mockRpcClient.listFollowed).toHaveBeenCalledTimes(2)
		})

		it('does not coalesce a post-invalidation caller onto the pre-invalidation in-flight', async () => {
			// Reproduce the stale-coalesce window: an RPC is in flight,
			// invalidateFollowerCache() runs, then a second caller arrives
			// before the first RPC settles. The second caller MUST issue
			// its own RPC (not be coalesced onto the now-stale in-flight),
			// otherwise it would receive the stale payload for its render.
			let releaseFirst: (groups: ProximityGroup[]) => void = () => {}
			const firstRpc = new Promise<ProximityGroup[]>((resolve) => {
				releaseFirst = resolve
			})
			const fresh = makeGroups(2)
			mockRpcClient.listFollowed
				.mockReturnValueOnce(firstRpc)
				.mockResolvedValueOnce(fresh)

			const firstCall = sut.listFollowed()
			sut.invalidateFollowerCache()
			const secondCall = sut.listFollowed()
			releaseFirst(makeGroups(1))

			await firstCall
			expect(await secondCall).toEqual(fresh)
			expect(mockRpcClient.listFollowed).toHaveBeenCalledTimes(2)
		})

		it('stale finally does not evict a newer post-invalidation in-flight (own-promise identity guard)', async () => {
			// Without the own-promise check in .finally(), this sequence
			// produces 3 RPC calls instead of 2:
			//   1. RPC-1 fires           → slot = promise1 (gen 0)
			//   2. invalidate()          → slot = null, gen = 1
			//   3. RPC-2 fires           → slot = promise2 (gen 1)
			//   4. RPC-1 settles         → buggy finally clears slot to null (evicts promise2)
			//   5. caller-3 arrives      → sees slot = null → fires RPC-3 unnecessarily
			// Both RPCs are hand-released here so settling order is deterministic
			// (mockResolvedValueOnce's microtask-queue artifact masks the bug).
			let releaseFirst: (g: ProximityGroup[]) => void = () => {}
			let releaseSecond: (g: ProximityGroup[]) => void = () => {}
			const firstRpc = new Promise<ProximityGroup[]>((r) => {
				releaseFirst = r
			})
			const secondRpc = new Promise<ProximityGroup[]>((r) => {
				releaseSecond = r
			})
			mockRpcClient.listFollowed
				.mockReturnValueOnce(firstRpc)
				.mockReturnValueOnce(secondRpc)
				// A third mock would only fire if the bug is present.
				.mockResolvedValueOnce(makeGroups(99))

			const firstCall = sut.listFollowed()
			sut.invalidateFollowerCache()
			const secondCall = sut.listFollowed()

			// Settle RPC-1 → its .finally() runs while RPC-2 is still pending.
			// With the fix, slot stays = promise2 (own-promise guard).
			// Without the fix, slot = null.
			releaseFirst(makeGroups(1))
			await firstCall

			// Caller-3 must coalesce onto RPC-2 (slot still occupied if guard works).
			const thirdCall = sut.listFollowed()

			// Settle RPC-2 → both secondCall and thirdCall resolve to the same value.
			releaseSecond(makeGroups(2))
			const [b, c] = await Promise.all([secondCall, thirdCall])

			expect(mockRpcClient.listFollowed).toHaveBeenCalledTimes(2)
			expect(c).toEqual(b)
		})
	})

	describe('SignedOut', () => {
		// @spec components/infrastructure/fan/web/route/timetable "A new home area or a sign-out"
		it('drops the concerts read for the old home area', async () => {
			mockRpcClient.listFollowed.mockResolvedValue(makeGroups(1))
			await sut.listFollowed()
			sut.setDateGroups('JP-13|2026-04-01|a1', [])

			homeChangedHandler?.()

			expect(sut.peekDateGroups('JP-13|2026-04-01|a1')).toBeNull()
			await sut.listFollowed()
			expect(mockRpcClient.listFollowed).toHaveBeenCalledTimes(2)
		})

		// @spec components/infrastructure/fan/web/route/timetable "A new home area or a sign-out"
		it('drops every cached list and the timetable view state', async () => {
			mockRpcClient.listFollowed.mockResolvedValue(makeGroups(1))
			await sut.listFollowed()
			sut.setDateGroups('JP-13|2026-04-01|a1', [])
			sut.addArtistWithConcerts('a1')

			signedOutHandler?.()

			expect(sut.peekDateGroups('JP-13|2026-04-01|a1')).toBeNull()
			expect(sut.artistsWithConcertsCount).toBe(0)
			await sut.listFollowed()
			expect(mockRpcClient.listFollowed).toHaveBeenCalledTimes(2)
		})
	})

	describe('toDateGroups — lanes', () => {
		/** A concert of artist `a1` with the given event id on 2026-07-15. */
		function concertOf(eventId: string): ResolvedConcert {
			return {
				event: create(EventSchema, {
					id: { value: eventId },
					localDate: { value: { year: 2026, month: 7, day: 15 } },
				}),
				artists: [{ id: { value: 'a1' }, name: { value: 'Band' } }],
			} as unknown as ResolvedConcert
		}

		// @spec components/infrastructure/fan/web/route/timetable "Concerts of several artists"
		it('keeps one group per date, in the order the server sends them', () => {
			const groupFor = (day: number, artistId: string) => ({
				date: { value: { year: 2026, month: 7, day } },
				home: [
					{
						...concertOf(`on-${day}`),
						event: create(EventSchema, {
							id: { value: `on-${day}` },
							localDate: { value: { year: 2026, month: 7, day } },
						}),
						artists: [{ id: { value: artistId }, name: { value: artistId } }],
					},
				],
				nearby: [],
				away: [],
			})
			const followed = (id: string) =>
				[id, { artist: { id, name: id, mbid: '' }, hype: 'home' }] as const

			const groups = sut.toDateGroups(
				[groupFor(15, 'a1'), groupFor(20, 'a2')] as unknown as ProximityGroup[],
				new Map([followed('a1'), followed('a2')]),
			)

			expect(groups.map((g) => g.home.map((c) => c.id))).toEqual([
				['on-15'],
				['on-20'],
			])
		})

		// @spec components/infrastructure/fan/web/global/timetable-grid "Lane 1 - HOME STAGE"
		// @spec components/infrastructure/fan/web/global/timetable-grid "Lane 2 - NEAR STAGE"
		// @spec components/infrastructure/fan/web/global/timetable-grid "Lane 3 - AWAY STAGE"
		it('puts the proto fields home, nearby and away into the HOME, NEAR and AWAY lanes', () => {
			const [group] = sut.toDateGroups(
				[
					{
						date: { value: { year: 2026, month: 7, day: 15 } },
						home: [concertOf('in-home-1'), concertOf('in-home-2')],
						nearby: [concertOf('in-nearby')],
						away: [concertOf('in-away')],
					},
				] as unknown as ProximityGroup[],
				new Map([
					[
						'a1',
						{ artist: { id: 'a1', name: 'Band', mbid: '' }, hype: 'home' },
					],
				]),
			)

			expect(group.home.map((c) => c.id)).toEqual(['in-home-1', 'in-home-2'])
			expect(group.nearby.map((c) => c.id)).toEqual(['in-nearby'])
			expect(group.away.map((c) => c.id)).toEqual(['in-away'])
		})
	})

	describe('rendered timetable', () => {
		const KEY = 'JP-13|2026-04-01|a1'
		const groups = [
			{ dateKey: '2026-04-01', home: [], nearby: [], away: [] },
		] as never

		it('returns null before any load is stored', () => {
			expect(sut.peekDateGroups(KEY)).toBeNull()
		})

		it('returns the stored groups for the inputs they were built from', () => {
			sut.setDateGroups(KEY, groups)
			expect(sut.peekDateGroups(KEY)).toBe(groups)
		})

		it('returns nothing for other inputs (another home area, window or follow set)', () => {
			sut.setDateGroups(KEY, groups)
			expect(sut.peekDateGroups('JP-27|2026-04-01|a1')).toBeNull()
			expect(sut.peekDateGroups('|2026-04-01|a1')).toBeNull()
			expect(sut.peekDateGroups('JP-13|2026-04-01|a1,a2')).toBeNull()
		})

		it('keeps the scroll place across a refresh of the same timetable only', () => {
			const anchor = { dateKey: '2026-04-01', offset: 40 }
			sut.setDateGroups(KEY, groups)
			sut.saveTimetableAnchor(KEY, anchor)

			sut.setDateGroups(KEY, groups)
			expect(sut.timetableAnchor(KEY)).toEqual(anchor)

			sut.setDateGroups('JP-27|2026-04-01|a1', groups)
			expect(sut.timetableAnchor('JP-27|2026-04-01|a1')).toBeNull()
			expect(sut.timetableAnchor(KEY)).toBeNull()
		})

		it('clears the timetable on invalidateFollowerCache', () => {
			sut.setDateGroups(KEY, [])
			sut.invalidateFollowerCache()
			expect(sut.peekDateGroups(KEY)).toBeNull()
		})
	})
})

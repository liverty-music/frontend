import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { Artist } from '../entities/artist'
import { SignedOut } from './events/signed-out'

// ── Mocks ──────────────────────────────────────────────────────────────────

const mockLogger = {
	scopeTo: () => ({
		info: vi.fn(),
		warn: vi.fn(),
		error: vi.fn(),
		debug: vi.fn(),
	}),
}

const mockArtistStore = {
	listTop: vi.fn(async (): Promise<Artist[]> => []),
	listSimilar: vi.fn(
		async (_id: string, _limit: number): Promise<Artist[]> => [],
	),
}

let followedArtists: Artist[] = []
const mockFollowStore = {
	get followedArtists() {
		return followedArtists
	},
	get followedIds(): ReadonlySet<string> {
		return new Set(followedArtists.map((a) => a.id))
	},
}

type Handler = (event: unknown) => void
const subscriptions = new Map<unknown, Handler>()
const mockEa = {
	subscribe: vi.fn((channel: unknown, handler: Handler) => {
		subscriptions.set(channel, handler)
		return { dispose: vi.fn() }
	}),
	publish: vi.fn(),
}

vi.mock('../util/detect-country', () => ({
	detectCountryFromTimezone: () => 'US',
}))

vi.mock('aurelia', async (importOriginal) => {
	const actual = await importOriginal<typeof import('aurelia')>()
	return {
		...actual,
		resolve: vi.fn((token: unknown) => {
			const map: Record<string, unknown> = {
				ILogger: mockLogger,
				IArtistStore: mockArtistStore,
				IFollowStore: mockFollowStore,
				IEventAggregator: mockEa,
			}
			const tokenAny = token as { friendlyName?: string }
			return map[tokenAny.friendlyName ?? ''] ?? {}
		}),
		observable: actual.observable,
	}
})

import { ArtistBubbleStore } from './artist-bubble-store'

function artist(id: string, name = id): Artist {
	return { id, name, mbid: '' } as Artist
}

function deferred<T>(): {
	promise: Promise<T>
	resolve: (v: T) => void
	reject: (e: unknown) => void
} {
	let resolve!: (v: T) => void
	let reject!: (e: unknown) => void
	const promise = new Promise<T>((res, rej) => {
		resolve = res
		reject = rej
	})
	return { promise, resolve, reject }
}

async function flush(): Promise<void> {
	for (let i = 0; i < 10; i++) await Promise.resolve()
}

function ids(prefix: string, n: number): Artist[] {
	return Array.from({ length: n }, (_, i) => artist(`${prefix}${i}`))
}

// Seed the field through the production load path (the store is now the single
// cache; the field is only mutated via its own methods). Uses the global-top
// path (no follows), so callers set `followedArtists` AFTER seeding.
async function seed(
	store: ArtistBubbleStore,
	artists: Artist[],
): Promise<void> {
	mockArtistStore.listTop.mockResolvedValueOnce(artists)
	await store.loadInitial()
}

describe('ArtistBubbleStore', () => {
	let sut: ArtistBubbleStore

	beforeEach(() => {
		vi.clearAllMocks()
		subscriptions.clear()
		followedArtists = []
		mockArtistStore.listTop.mockImplementation(async () => [])
		mockArtistStore.listSimilar.mockImplementation(async () => [])
		sut = new ArtistBubbleStore()
	})

	describe('loadInitial — global top path', () => {
		// @spec components/infrastructure/fan/web/route/discovery "No followed artists (Step 1-a)"
		it('sets the field to the top artists when nothing is followed', async () => {
			mockArtistStore.listTop.mockResolvedValue([
				artist('a'),
				artist('b'),
				artist('c'),
			])

			await sut.loadInitial()

			expect(mockArtistStore.listTop).toHaveBeenCalledWith('US', 50)
			expect(mockArtistStore.listSimilar).not.toHaveBeenCalled()
			expect(sut.field.map((a) => a.id)).toEqual(['a', 'b', 'c'])
		})

		// @spec components/infrastructure/fan/web/route/discovery "Cache is updated after each successful load"
		it('holds the loaded field as the single in-session cache', async () => {
			mockArtistStore.listTop.mockResolvedValue([artist('a')])
			await sut.loadInitial()
			// The singleton's field IS the cache — no second snapshot is persisted.
			expect(sut.field.map((a) => a.id)).toEqual(['a'])
		})
	})

	describe('loadInitial — path reported for the reveal timing', () => {
		it('records the top path with no seeds when nothing is followed', async () => {
			await sut.loadInitial()
			expect(sut.lastInitialLoad).toEqual({ path: 'top', seedCount: 0 })
		})

		it('records the seed-similar path and seed count before any seed answers', () => {
			followedArtists = ids('f', 7)
			mockArtistStore.listSimilar.mockReturnValue(new Promise(() => {}))

			void sut.loadInitial()

			expect(sut.lastInitialLoad).toEqual({
				path: 'seed_similar',
				seedCount: 5,
			})
		})

		it('forgets the path on sign-out', async () => {
			await sut.loadInitial()
			subscriptions.get(SignedOut)?.(new SignedOut('signed_out'))
			expect(sut.lastInitialLoad).toBeNull()
		})
	})

	describe('loadInitial — seed-similar path', () => {
		// @spec components/infrastructure/fan/web/route/discovery "Sparse seed-similar results are topped up"
		it('tops up sparse seed-similar with top artists, similar first, deduped', async () => {
			followedArtists = [artist('seed')]
			mockArtistStore.listSimilar.mockResolvedValue([
				artist('s1'),
				artist('s2'),
				artist('s3'),
			])
			mockArtistStore.listTop.mockResolvedValue([
				artist('t1'),
				artist('t2'),
				artist('s2'), // duplicate of a similar result — must be deduped out
			])

			await sut.loadInitial()

			expect(mockArtistStore.listSimilar).toHaveBeenCalled()
			expect(mockArtistStore.listTop).toHaveBeenCalledWith('US', 50)
			expect(sut.field.map((a) => a.id)).toEqual(['s1', 's2', 's3', 't1', 't2'])
		})

		// @spec components/infrastructure/fan/web/route/discovery "Sufficient seed-similar results are not diluted"
		it('does not top up when seed-similar already meets the target, even though top was fetched', async () => {
			followedArtists = [artist('seed')]
			mockArtistStore.listSimilar.mockResolvedValue(ids('s', 35))
			mockArtistStore.listTop.mockResolvedValue([artist('t1')])

			await sut.loadInitial()

			expect(sut.field).toHaveLength(35)
			expect(sut.field.some((a) => a.id === 't1')).toBe(false)
		})

		// @spec components/infrastructure/fan/web/route/discovery "Empty seed-similar still fills the field"
		it('fills the field with top artists when every seed fails', async () => {
			followedArtists = [artist('f1'), artist('f2')]
			mockArtistStore.listSimilar.mockRejectedValue(new Error('unavailable'))
			mockArtistStore.listTop.mockResolvedValue([artist('t1'), artist('t2')])

			await sut.loadInitial()

			expect(sut.field.map((a) => a.id)).toEqual(['t1', 't2'])
		})

		// @spec components/infrastructure/fan/web/route/discovery "Top-up does not wait for a second round trip"
		it('requests the top-up together with the seeds, not after them', async () => {
			followedArtists = [artist('f1')]
			const seed = deferred<Artist[]>()
			mockArtistStore.listSimilar.mockReturnValue(seed.promise)
			mockArtistStore.listTop.mockResolvedValue([artist('t1')])

			const load = sut.loadInitial()
			// The top-up is already in flight while the seed is still pending.
			expect(mockArtistStore.listTop).toHaveBeenCalledTimes(1)

			seed.resolve([artist('s1')])
			await load

			expect(mockArtistStore.listTop).toHaveBeenCalledTimes(1)
			expect(sut.field.map((a) => a.id)).toEqual(['s1', 't1'])
		})

		// @spec components/infrastructure/fan/web/route/discovery "User has followed artists (Step 1-b)"
		it('asks for similar artists of each seed with the limit spread over 50', async () => {
			followedArtists = [artist('f1'), artist('f2')]

			await sut.loadInitial()

			expect(mockArtistStore.listSimilar).toHaveBeenCalledTimes(2)
			expect(mockArtistStore.listSimilar).toHaveBeenCalledWith('f1', 25)
			expect(mockArtistStore.listSimilar).toHaveBeenCalledWith('f2', 25)
		})

		// @spec components/infrastructure/fan/web/route/discovery "Seed selection with fewer than 5 followed artists"
		it('uses every followed artist as a seed when fewer than 5 are followed', async () => {
			followedArtists = [artist('f1'), artist('f2'), artist('f3')]

			await sut.loadInitial()

			const seeds = mockArtistStore.listSimilar.mock.calls.map((c) => c[0])
			expect(seeds.sort()).toEqual(['f1', 'f2', 'f3'])
			for (const call of mockArtistStore.listSimilar.mock.calls) {
				expect(call[1]).toBe(16)
			}
		})

		// @spec components/infrastructure/fan/web/route/discovery "User has followed artists (Step 1-b)"
		it('asks for the same 50 whatever the field shows, and takes the seeds in turn', async () => {
			followedArtists = [artist('f1'), artist('f2')]
			sut.setDisplayCount(17)
			mockArtistStore.listSimilar.mockImplementation(async (id: string) =>
				id === 'f1' ? ids('a', 25) : ids('b', 25),
			)

			await sut.loadInitial()

			for (const call of mockArtistStore.listSimilar.mock.calls) {
				expect(call[1]).toBe(25)
			}
			// One from each seed before the second from any.
			expect(sut.field.slice(0, 6).map((a) => a.id)).toEqual([
				'a0',
				'b0',
				'a1',
				'b1',
				'a2',
				'b2',
			])
			expect(sut.field).toHaveLength(50)
		})

		// @spec components/infrastructure/fan/web/route/discovery "A small screen shows artists of every seed"
		it('shows artists similar to every seed among the 17 a small field shows', async () => {
			followedArtists = ids('f', 5)
			sut.setDisplayCount(17)
			mockArtistStore.listSimilar.mockImplementation(async (id: string) =>
				ids(`${id}-s`, 10),
			)

			await sut.loadInitial()

			const shown = sut.field.slice(0, 17)
			for (const seed of followedArtists) {
				expect(shown.some((a) => a.id.startsWith(`${seed.id}-s`))).toBe(true)
			}
			// The rest stay in the field, behind the shown ones.
			expect(sut.field).toHaveLength(50)
			expect(sut.shownArtistCount).toBe(17)
		})

		it('picks 5 seeds at 10 each when more than 5 are followed', async () => {
			followedArtists = ids('f', 8)

			await sut.loadInitial()

			expect(mockArtistStore.listSimilar).toHaveBeenCalledTimes(5)
			for (const call of mockArtistStore.listSimilar.mock.calls) {
				expect(call[1]).toBe(10)
			}
		})
	})

	describe('loadInitial — progressive reveal on a cold visit', () => {
		function realIds(field: readonly Artist[]): string[] {
			return field.filter((a) => !a.isGhost).map((a) => a.id)
		}
		function ghostCount(field: readonly Artist[]): number {
			return field.filter((a) => a.isGhost).length
		}

		// @spec components/infrastructure/fan/web/route/discovery "Seed results are revealed as each seed answers"
		// @spec components/infrastructure/fan/web/route/discovery "Cold visit uses ghost bubbles"
		it('replaces ghosts with each seed result as it arrives, deduped and without follows', async () => {
			followedArtists = [artist('f1'), artist('f2')]
			const s1 = deferred<Artist[]>()
			const s2 = deferred<Artist[]>()
			mockArtistStore.listSimilar.mockImplementation(async (id: string) =>
				id === 'f1' ? s1.promise : s2.promise,
			)
			mockArtistStore.listTop.mockResolvedValue([])
			expect(sut.prepareEntry()).toBe(true)

			const load = sut.loadInitial()
			// The second seed answers first: its artists show at once, minus the
			// followed artist and the duplicate, and ghosts fill the rest.
			s2.resolve([artist('b1'), artist('f1'), artist('b1'), artist('b2')])
			await flush()
			expect(realIds(sut.field)).toEqual(['b1', 'b2'])
			expect(ghostCount(sut.field)).toBe(48)

			s1.resolve([artist('a1'), artist('b2')])
			await load
			expect(ghostCount(sut.field)).toBe(0)
		})

		// @spec components/infrastructure/fan/web/route/discovery "Progressive reveal converges to the all-at-once field"
		it('ends with the same field as an all-at-once load, with no ghost left', async () => {
			followedArtists = [artist('f1'), artist('f2'), artist('f3')]
			const results: Record<string, Artist[]> = {
				f1: [artist('a1'), artist('x'), artist('f2')],
				f2: [artist('b1'), artist('x')],
				f3: ids('c', 12),
			}
			mockArtistStore.listTop.mockResolvedValue([artist('t1'), artist('a1')])

			// All at once: no ghosts on the field, so no partial commits.
			mockArtistStore.listSimilar.mockImplementation(
				async (id: string) => results[id],
			)
			const once = new ArtistBubbleStore()
			await once.loadInitial()

			// Progressive: seeds answer one by one in reverse order.
			const pending = new Map<string, ReturnType<typeof deferred<Artist[]>>>()
			mockArtistStore.listSimilar.mockImplementation((id: string) => {
				const d = deferred<Artist[]>()
				pending.set(id, d)
				return d.promise
			})
			sut.prepareEntry()
			const load = sut.loadInitial()
			for (const id of ['f3', 'f2', 'f1']) {
				pending.get(id)?.resolve(results[id])
				await flush()
			}
			await load

			expect(new Set(sut.field.map((a) => a.id))).toEqual(
				new Set(once.field.map((a) => a.id)),
			)
			expect(ghostCount(sut.field)).toBe(0)
		})

		// @spec components/infrastructure/fan/web/route/discovery "A failed seed does not hold back the others"
		it('reveals the answering seeds while another seed fails', async () => {
			followedArtists = [artist('f1'), artist('f2')]
			const s1 = deferred<Artist[]>()
			mockArtistStore.listSimilar.mockImplementation(async (id: string) =>
				id === 'f1' ? s1.promise : [artist('b1')],
			)
			mockArtistStore.listTop.mockResolvedValue([])
			sut.prepareEntry()

			const load = sut.loadInitial()
			await flush()
			expect(realIds(sut.field)).toEqual(['b1'])

			s1.reject(new Error('unavailable'))
			await load
			expect(sut.field.map((a) => a.id)).toEqual(['b1'])
		})

		it('does not mix ghosts into a real field on a stale re-entry reload', async () => {
			await seed(sut, [artist('old')])
			followedArtists = [artist('f1')]
			const s1 = deferred<Artist[]>()
			mockArtistStore.listSimilar.mockReturnValue(s1.promise)

			const load = sut.loadInitial()
			s1.resolve([artist('s1')])
			await flush()
			expect(ghostCount(sut.field)).toBe(0)
			await load
		})
	})

	describe('loadSimilar during a field load', () => {
		it('waits for the initial load, then adds similar artists instead of reporting none', async () => {
			followedArtists = [artist('f1')]
			const s1 = deferred<Artist[]>()
			mockArtistStore.listSimilar.mockImplementation(
				async (_id: string, limit: number) =>
					limit === 30 ? [artist('tapSim')] : s1.promise,
			)
			mockArtistStore.listTop.mockResolvedValue([])
			sut.prepareEntry()

			const load = sut.loadInitial()
			const tap = sut.loadSimilar('b1', { x: 1, y: 2 })
			s1.resolve([artist('b1'), artist('b2')])

			await load
			expect(await tap).toBe(true)
			expect(sut.field.some((a) => a.id === 'tapSim')).toBe(true)
		})

		it('waits for the re-entry top-up, so the refresh does not overwrite the tap', async () => {
			await seed(sut, [artist('a'), artist('b'), artist('c')])
			const top = deferred<Artist[]>()
			mockArtistStore.listTop.mockReturnValue(top.promise)
			mockArtistStore.listSimilar.mockResolvedValue([artist('tapSim')])

			// The field is fresh but below the floor, so re-entry tops it up.
			const refresh = sut.reenter()
			const tap = sut.loadSimilar('a', { x: 1, y: 2 })
			await flush()
			expect(mockArtistStore.listSimilar).not.toHaveBeenCalled()

			top.resolve([artist('t1'), artist('t2')])
			await refresh
			expect(await tap).toBe(true)
			expect(sut.field.map((x) => x.id)).toEqual([
				'tapSim',
				'a',
				'b',
				'c',
				't1',
				't2',
			])
		})
	})

	describe('invariants applied once at the field boundary', () => {
		// @spec components/infrastructure/fan/web/route/discovery "Deduplication on initial load (Step 2)"
		// @spec components/infrastructure/fan/web/route/discovery "Followed exclusion happens once"
		it('excludes followed artists when producing the field', async () => {
			followedArtists = [artist('b')]
			mockArtistStore.listTop.mockResolvedValue([
				artist('a'),
				artist('b'),
				artist('c'),
			])

			await sut.reset()

			expect(sut.field.map((a) => a.id)).toEqual(['a', 'c'])
		})

		// @spec components/infrastructure/fan/web/route/discovery "Capacity enforced once"
		it('caps the field to 50 (tail-drop) on a full replace', async () => {
			mockArtistStore.listTop.mockResolvedValue(ids('x', 60))
			await sut.reset()
			expect(sut.field).toHaveLength(50)
			expect(sut.field[0].id).toBe('x0') // head kept
		})

		// The canvas reloads from the field's new reference, so its bodies match
		// the pool; the physics side is bubble-physics.spec.ts, and the whole path
		// in the running app is e2e/functional/discovery-search-bar.spec.ts.
		it('publishes a new frozen array reference on each update', async () => {
			mockArtistStore.listTop.mockResolvedValue([artist('a')])
			const before = sut.field
			await sut.reset()
			expect(sut.field).not.toBe(before)
			expect(Object.isFrozen(sut.field)).toBe(true)
		})
	})

	describe('reset', () => {
		// @spec components/infrastructure/fan/web/route/discovery "Reset clears accumulated discovery state"
		it('forgets what was shown and retired, so those artists can come back', async () => {
			await seed(sut, [artist('a'), artist('b')])
			// A tap top-up: s1 is shown, and the oldest bubbles may be retired.
			sut.addAt([artist('s1')], { x: 1, y: 1 })
			mockArtistStore.listTop.mockResolvedValue([artist('c')])
			await sut.reset()
			expect(sut.field.map((a) => a.id)).toEqual(['c'])

			// Before the reset, a, b and s1 were all seen and would be filtered
			// out of a top-up; after it only the new field is remembered.
			const added = sut.addAt([artist('a'), artist('s1'), artist('c')])

			expect(added.map((a) => a.id)).toEqual(['a', 's1'])
			expect(sut.field.map((a) => a.id)).toEqual(['a', 's1', 'c'])
		})
	})

	describe('shownArtistCount', () => {
		it('counts real artists only, up to the display count', async () => {
			expect(sut.prepareEntry()).toBe(true)
			expect(sut.shownArtistCount).toBe(0)

			await seed(sut, ids('a', 40))
			expect(sut.shownArtistCount).toBe(40)
			sut.setDisplayCount(30)
			expect(sut.shownArtistCount).toBe(30)
		})
	})

	describe('prepareEntry', () => {
		// @spec components/infrastructure/fan/web/route/discovery "Cache excludes followed artists on re-entry"
		it('re-applies invariants on entry, dropping artists followed while away', async () => {
			await seed(sut, [artist('a'), artist('b'), artist('c')])
			followedArtists = [artist('b')] // followed b on another route while away
			sut.prepareEntry()
			expect(sut.field.map((a) => a.id)).toEqual(['a', 'c'])
		})

		// @spec components/infrastructure/fan/web/route/discovery "Re-entry with all cached artists already followed"
		it('shows no ghosts when every cached artist was followed, then refills on the refresh', async () => {
			sut.prepareEntry() // the first visit
			await seed(sut, [artist('a'), artist('b')])
			followedArtists = [artist('a'), artist('b')]

			expect(sut.prepareEntry()).toBe(false)
			expect(sut.field).toHaveLength(0)

			mockArtistStore.listSimilar.mockResolvedValue([])
			mockArtistStore.listTop.mockResolvedValue([artist('t1'), artist('t2')])
			await sut.reenter()

			expect(sut.field.map((x) => x.id)).toEqual(['t1', 't2'])
			expect(sut.field.some((x) => x.isGhost)).toBe(false)
		})

		// @spec components/infrastructure/fan/web/route/discovery "Initial load starts during start-up when the app opens on Discovery"
		it('treats the first display of a field built during start-up as a cold visit, without ghosts', async () => {
			mockArtistStore.listTop.mockResolvedValue([artist('a'), artist('b')])
			sut.prefetchInitial()
			await flush()

			expect(sut.prepareEntry()).toBe(true)
			expect(sut.field.map((x) => x.id)).toEqual(['a', 'b'])
			expect(sut.prepareEntry()).toBe(false)
		})

		// @spec components/infrastructure/fan/web/route/discovery "Seeds come from the follows kept on the device"
		it('chooses the seeds of a start-up load from the given follows and drops what the fresh follow list holds', async () => {
			// The kept list names k1/k2; this session's list (arrived since)
			// also follows `b1`, which a seed suggests.
			followedArtists = [artist('k1'), artist('k2'), artist('b1')]
			mockArtistStore.listSimilar.mockImplementation(async (id: string) =>
				id === 'k1' ? [artist('a1'), artist('b1')] : [artist('a2')],
			)

			sut.prefetchInitial([artist('k1'), artist('k2')])
			await flush()
			await flush()

			const seeds = mockArtistStore.listSimilar.mock.calls.map((c) => c[0])
			expect(seeds.sort()).toEqual(['k1', 'k2'])
			expect(sut.field.map((x) => x.id).sort()).toEqual(['a1', 'a2'])
		})

		it('does not start a start-up load once the field has been shown', () => {
			sut.prepareEntry()
			sut.prefetchInitial()
			expect(mockArtistStore.listTop).not.toHaveBeenCalled()
		})

		it('reveals the seeds of a start-up load into the ghosts once the route shows them', async () => {
			followedArtists = [artist('f1'), artist('f2')]
			const s1 = deferred<Artist[]>()
			const s2 = deferred<Artist[]>()
			mockArtistStore.listSimilar.mockImplementation(async (id: string) =>
				id === 'f1' ? s1.promise : s2.promise,
			)
			sut.prefetchInitial()

			// The route shows the field before any seed answered: ghosts.
			expect(sut.prepareEntry()).toBe(true)
			s1.resolve([artist('a1')])
			await flush()
			expect(sut.field.filter((x) => !x.isGhost).map((x) => x.id)).toEqual([
				'a1',
			])

			s2.resolve([artist('b1')])
			await flush()
			await flush()
		})

		it('paints ghost placeholders on a cold visit (empty field)', () => {
			expect(sut.prepareEntry()).toBe(true)
			expect(sut.field).toHaveLength(50)
			expect(sut.field.every((a) => a.isGhost === true)).toBe(true)
		})

		it('reports no cold visit when it repaints a cached field', async () => {
			expect(sut.prepareEntry()).toBe(true) // the first visit
			await seed(sut, [artist('a')])
			expect(sut.prepareEntry()).toBe(false)
		})
	})

	describe('a field load that fails', () => {
		const error = new Error('unavailable')

		// @spec components/infrastructure/fan/web/global/ui-primitives "A screen that fails to load"
		it('leaves no ghost waiting and says that the load failed', async () => {
			mockArtistStore.listTop.mockRejectedValueOnce(error)
			sut.prepareEntry()

			await expect(sut.reenter()).rejects.toThrow(error)

			expect(sut.field).toHaveLength(0)
			expect(sut.loadFailed).toBe(true)
		})

		it('shows the ghosts again for the next try, then its artists', async () => {
			mockArtistStore.listTop.mockRejectedValueOnce(error)
			sut.prepareEntry()
			await sut.reenter().catch(() => undefined)

			expect(sut.prepareEntry()).toBe(false)
			expect(sut.field.every((a) => a.isGhost)).toBe(true)
			expect(sut.field).toHaveLength(50)
			expect(sut.loadFailed).toBe(false)

			mockArtistStore.listTop.mockResolvedValue([artist('t1')])
			await sut.reenter()

			expect(sut.field.map((a) => a.id)).toEqual(['t1'])
			expect(sut.loadFailed).toBe(false)
		})

		it('ends with a reset that brings artists', async () => {
			mockArtistStore.listTop.mockRejectedValueOnce(error)
			sut.prepareEntry()
			await sut.reenter().catch(() => undefined)

			mockArtistStore.listTop.mockResolvedValue([artist('t1')])
			await sut.reset()

			expect(sut.loadFailed).toBe(false)
		})

		it('keeps the similar artists that arrived when only their top-up fails', async () => {
			followedArtists = [artist('f1')]
			mockArtistStore.listSimilar.mockResolvedValue([artist('s1')])
			mockArtistStore.listTop.mockRejectedValueOnce(error)
			sut.prepareEntry()

			await expect(sut.reenter()).rejects.toThrow(error)

			expect(sut.field.map((a) => a.id)).toEqual(['s1'])
			expect(sut.loadFailed).toBe(false)
		})

		it('keeps the similar artists that answered a start-up load before the route showed the field', async () => {
			followedArtists = [artist('f1')]
			const top = deferred<Artist[]>()
			mockArtistStore.listSimilar.mockResolvedValue([artist('s1')])
			mockArtistStore.listTop.mockReturnValueOnce(top.promise)
			sut.prefetchInitial()
			await flush()
			sut.prepareEntry()

			const entry = sut.reenter()
			top.reject(error)

			await expect(entry).rejects.toThrow(error)
			expect(sut.field.map((a) => a.id)).toEqual(['s1'])
			expect(sut.loadFailed).toBe(false)
		})

		it('keeps a stale field as it was when its reload fails', async () => {
			await seed(sut, [artist('old1'), artist('old2')])
			vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 60 * 60 * 1000)
			followedArtists = [artist('f1')]
			mockArtistStore.listSimilar.mockResolvedValue([artist('s1')])
			mockArtistStore.listTop.mockRejectedValueOnce(error)

			await expect(sut.reenter()).rejects.toThrow(error)
			vi.restoreAllMocks()

			expect(sut.field.map((a) => a.id)).toEqual(['old1', 'old2'])
		})

		it('loads on a retry after a similar load still running brings nothing', async () => {
			mockArtistStore.listTop.mockRejectedValueOnce(error)
			sut.prepareEntry()
			await sut.reenter().catch(() => undefined)

			// A follow from the search asks for similar artists, slowly.
			const similar = deferred<Artist[]>()
			mockArtistStore.listSimilar.mockReturnValueOnce(similar.promise)
			const tap = sut.loadSimilar('x', { x: 1, y: 2 })
			await flush()
			mockArtistStore.listTop.mockResolvedValue([artist('t1')])
			sut.prepareEntry()
			const retry = sut.reenter()
			similar.reject(error)
			await tap.catch(() => undefined)
			await retry

			expect(sut.field.map((a) => a.id)).toEqual(['t1'])
		})

		it('tells the route about a start-up load that fails after the route joined it', async () => {
			const top = deferred<Artist[]>()
			mockArtistStore.listTop.mockReturnValueOnce(top.promise)
			sut.prefetchInitial()
			sut.prepareEntry()

			const entry = sut.reenter()
			top.reject(error)

			await expect(entry).rejects.toThrow(error)
			expect(sut.loadFailed).toBe(true)
			expect(mockArtistStore.listTop).toHaveBeenCalledTimes(1)
		})
	})

	describe('restore', () => {
		// @spec components/infrastructure/fan/web/route/discovery "Signed-in follow fails"
		it('puts a tapped bubble back although it was already seen on the field', async () => {
			await seed(sut, [artist('a'), artist('b')])
			sut.remove('b')

			sut.restore(artist('b'), { x: 3, y: 4 })

			// First in the field, so it is shown again at once.
			expect(sut.field.map((a) => a.id)).toEqual(['b', 'a'])
			expect(sut.pendingPlacements.get('b')).toEqual({ x: 3, y: 4 })
		})

		it('leaves an artist followed meanwhile off the field', async () => {
			await seed(sut, [artist('a'), artist('b')])
			sut.remove('b')
			followedArtists = [artist('b')]

			sut.restore(artist('b'), { x: 3, y: 4 })

			expect(sut.field.map((a) => a.id)).toEqual(['a'])
		})
	})

	describe('addAt — newcomers first', () => {
		// The field owner caps every update, a top-up included. The physics layer
		// keeps only a safety ceiling that a field within capacity never reaches.
		// @spec components/infrastructure/fan/web/route/discovery "Capacity enforced once"
		// @spec components/infrastructure/fan/web/route/discovery "Adding bubbles exceeding capacity"
		it('puts new candidates first and drops the members past 50 from the end', async () => {
			await seed(sut, ids('old', 50))
			const added = sut.addAt([artist('new0'), artist('new1')], {
				x: 10,
				y: 20,
			})

			expect(added.map((a) => a.id)).toEqual(['new0', 'new1'])
			expect(sut.field).toHaveLength(50)
			expect(sut.field.slice(0, 3).map((a) => a.id)).toEqual([
				'new0',
				'new1',
				'old0',
			])
			// The last two members left the field.
			expect(sut.field.some((a) => a.id === 'old48')).toBe(false)
			expect(sut.field.some((a) => a.id === 'old49')).toBe(false)
		})

		// @spec components/infrastructure/fan/web/route/discovery "Adding bubbles within capacity"
		it('adds every candidate to the front and keeps every member under the cap', async () => {
			await seed(sut, ids('old', 20))

			sut.addAt(ids('new', 5), { x: 1, y: 1 })

			expect(sut.field.map((a) => a.id)).toEqual([
				...ids('new', 5).map((a) => a.id),
				...ids('old', 20).map((a) => a.id),
			])
		})

		// @spec components/infrastructure/fan/web/route/discovery "Similar artists push the oldest shown bubbles out of sight"
		it('shows 10 new similar artists at once and moves the 10 earliest shown behind them', async () => {
			await seed(sut, ids('old', 45))
			sut.setDisplayCount(30)

			sut.addAt(ids('new', 10), { x: 5, y: 6 })

			const shown = sut.field.slice(0, 30).map((a) => a.id)
			expect(shown).toEqual([
				...ids('new', 10).map((a) => a.id),
				...ids('old', 20).map((a) => a.id),
			])
			// They spawn from the tapped bubble's position.
			for (const a of ids('new', 10)) {
				expect(sut.pendingPlacements.get(a.id)).toEqual({ x: 5, y: 6 })
			}
			// old20..old29 wait in the field; the last 5 left it.
			expect(sut.field).toHaveLength(50)
			expect(sut.field.slice(30, 40).map((a) => a.id)).toEqual(
				ids('old', 45)
					.slice(20, 30)
					.map((a) => a.id),
			)
			expect(sut.field.some((a) => a.id === 'old40')).toBe(false)
		})

		// @spec components/infrastructure/fan/web/route/discovery "Similar artists push the oldest shown bubbles out of sight"
		it('pushes out shown bubbles of the earliest arrival, keeping a later tap’s bubbles shown', async () => {
			// 35 members arrive first, then a tap adds 10: 45 members, 30 shown.
			await seed(sut, ids('old', 35))
			sut.setDisplayCount(30)
			sut.addAt(ids('mid', 10), { x: 1, y: 1 })
			const shownBefore = sut.field.slice(0, 30).map((a) => a.id)

			sut.addAt(ids('new', 10), { x: 5, y: 6 })

			const shownAfter = new Set(sut.field.slice(0, 30).map((a) => a.id))
			const pushedOut = shownBefore.filter((id) => !shownAfter.has(id))
			expect(pushedOut).toHaveLength(10)
			// Every bubble pushed out is one of the first arrivals; every bubble
			// of the later tap is still shown.
			expect(pushedOut.every((id) => id.startsWith('old'))).toBe(true)
			for (const a of ids('mid', 10)) expect(shownAfter.has(a.id)).toBe(true)
		})

		// A top-up is a source of the field too: followed artists are excluded by
		// the field owner here, as for a reset.
		// @spec components/infrastructure/fan/web/route/discovery "Followed exclusion happens once"
		it('leaves followed artists out of a top-up', async () => {
			await seed(sut, [artist('a')])
			followedArtists = [artist('f1')]

			const added = sut.addAt([artist('f1'), artist('s1')], { x: 1, y: 1 })

			expect(added.map((a) => a.id)).toEqual(['s1'])
			expect(sut.field.map((a) => a.id)).toEqual(['s1', 'a'])
		})

		it('records placement hints for the added ids', async () => {
			await seed(sut, [artist('a')])
			sut.addAt([artist('b')], { x: 42, y: 7 })
			expect(sut.pendingPlacements.get('b')).toEqual({ x: 42, y: 7 })
		})

		it('clears placement hints on the next full replace', async () => {
			await seed(sut, [artist('a')])
			sut.addAt([artist('b')], { x: 42, y: 7 })
			mockArtistStore.listTop.mockResolvedValue([artist('c')])
			await sut.reset()
			expect(sut.pendingPlacements.size).toBe(0)
		})
	})

	describe('remove', () => {
		it('removes an artist from the field', async () => {
			await seed(sut, [artist('a'), artist('b')])
			sut.remove('a')
			expect(sut.field.map((x) => x.id)).toEqual(['b'])
		})
	})

	describe('loadSimilar', () => {
		// @spec components/infrastructure/fan/web/route/discovery "Replacement bubbles partially available"
		// @spec components/infrastructure/fan/web/route/discovery "No similar artists found"
		it('adds only the unseen top artists, first in the field, when similar is exhausted', async () => {
			await seed(sut, [artist('tapped'), artist('seen1'), artist('seen2')])
			mockArtistStore.listSimilar.mockResolvedValue([artist('seen1')])
			mockArtistStore.listTop.mockResolvedValue([
				artist('seen1'),
				artist('seen2'),
				artist('new1'),
				artist('new2'),
			])

			const added = await sut.loadSimilar('tapped', { x: 1, y: 2 })

			expect(added).toBe(true)
			expect(sut.field.map((a) => a.id)).toEqual([
				'new1',
				'new2',
				'tapped',
				'seen1',
				'seen2',
			])
		})

		it('falls back to top artists when similar is exhausted', async () => {
			await seed(sut, [artist('tapped')])
			mockArtistStore.listSimilar.mockResolvedValue([]) // exhausted
			mockArtistStore.listTop.mockResolvedValue([artist('r1'), artist('r2')])

			const added = await sut.loadSimilar('tapped', { x: 1, y: 2 })

			expect(added).toBe(true)
			expect(mockArtistStore.listTop).toHaveBeenCalled()
			expect(sut.field.some((a) => a.id === 'r1')).toBe(true)
		})

		// @spec components/infrastructure/fan/web/route/discovery "Successful tap and refill (Steps 3-4)"
		it('runs a second quick tap’s load after the first, so both artists bring their similar artists', async () => {
			await seed(sut, [artist('a'), artist('b')])
			const firstSimilar = deferred<Artist[]>()
			mockArtistStore.listSimilar
				.mockReturnValueOnce(firstSimilar.promise)
				.mockResolvedValueOnce([artist('b1'), artist('b2')])

			const first = sut.loadSimilar('a', { x: 0, y: 0 })
			const second = sut.loadSimilar('b', { x: 0, y: 0 })
			await vi.waitFor(() =>
				expect(mockArtistStore.listSimilar).toHaveBeenCalledTimes(1),
			)
			// The second waits for the first instead of being refused.
			expect(mockArtistStore.listSimilar).toHaveBeenLastCalledWith('a', 30)

			firstSimilar.resolve([artist('a1'), artist('a2')])
			expect(await first).toBe(true)
			expect(await second).toBe(true)
			expect(mockArtistStore.listSimilar.mock.calls.map((c) => c[0])).toEqual([
				'a',
				'b',
			])
			const ids = sut.field.map((x) => x.id)
			expect(ids).toEqual(expect.arrayContaining(['a1', 'a2', 'b1', 'b2']))
			expect(new Set(ids).size).toBe(ids.length)
		})

		it('still runs the next tap’s load after one fails', async () => {
			await seed(sut, [artist('a'), artist('b')])
			mockArtistStore.listSimilar
				.mockRejectedValueOnce(new Error('unavailable'))
				.mockResolvedValueOnce([artist('b1')])

			const first = sut.loadSimilar('a', { x: 0, y: 0 })
			const second = sut.loadSimilar('b', { x: 0, y: 0 })

			await expect(first).rejects.toThrow('unavailable')
			expect(await second).toBe(true)
			expect(sut.field.some((x) => x.id === 'b1')).toBe(true)
		})
	})

	describe('SignedOut', () => {
		it('clears the field on sign-out (no cross-user bleed)', async () => {
			mockArtistStore.listTop.mockResolvedValue([artist('a')])
			await sut.reset()
			expect(sut.field).toHaveLength(1)

			const handler = subscriptions.get(SignedOut)
			expect(handler).toBeDefined()
			handler?.(new SignedOut('signed_out'))

			expect(sut.field).toHaveLength(0)
		})
	})

	describe('reenter — in-session field preservation (Phase 2)', () => {
		it('reuses a fresh field without re-fetching when nothing was followed', async () => {
			mockArtistStore.listTop.mockResolvedValue(ids('a', 40))
			await sut.loadInitial() // field=40, freshly built
			mockArtistStore.listTop.mockClear()

			await sut.reenter()

			// Fresh + above floor + no new follows → pure reuse, no wholesale re-fetch.
			expect(mockArtistStore.listTop).not.toHaveBeenCalled()
			expect(sut.field).toHaveLength(40)
		})

		it('removes only artists followed while away and keeps the rest (above floor → no top-up)', async () => {
			mockArtistStore.listTop.mockResolvedValue(ids('a', 40))
			await sut.loadInitial()
			// Followed a0–a4 on another route while away.
			followedArtists = ids('a', 5)
			mockArtistStore.listTop.mockClear()

			await sut.reenter()

			expect(sut.field).toHaveLength(35)
			expect(sut.field.some((x) => x.id === 'a0')).toBe(false)
			expect(sut.field.some((x) => x.id === 'a10')).toBe(true)
			expect(mockArtistStore.listTop).not.toHaveBeenCalled()
		})

		it('tops up to the display floor when follows thinned the field below it', async () => {
			mockArtistStore.listTop.mockResolvedValue(ids('a', 32))
			await sut.loadInitial() // field=32 (a0..a31), all tracked as seen
			followedArtists = ids('a', 10) // a0..a9 followed while away → 22 remain
			// Top-up fetch returns the seen a's (filtered) plus fresh b's.
			mockArtistStore.listTop.mockResolvedValue([
				...ids('a', 32),
				...ids('b', 20),
			])

			await sut.reenter()

			// 22 kept + 8 fresh b's = display floor (30); never a wholesale re-roll.
			expect(mockArtistStore.listTop).toHaveBeenCalled()
			expect(sut.field).toHaveLength(30)
			expect(sut.field.some((x) => x.id === 'a10')).toBe(true)
			expect(sut.field.filter((x) => x.id.startsWith('b'))).toHaveLength(8)
		})

		it('falls back to a full cold reload when the field is stale (past the reuse TTL)', async () => {
			vi.useFakeTimers()
			try {
				vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
				mockArtistStore.listTop.mockResolvedValue(ids('a', 40))
				await sut.loadInitial()

				// Return well past the 15-minute reuse TTL.
				vi.setSystemTime(new Date('2026-01-01T01:00:00Z'))
				mockArtistStore.listTop.mockClear()
				mockArtistStore.listTop.mockResolvedValue(ids('c', 40))

				await sut.reenter()

				expect(mockArtistStore.listTop).toHaveBeenCalled()
				expect(sut.field.some((x) => x.id === 'c0')).toBe(true)
			} finally {
				vi.useRealTimers()
			}
		})

		it('does a full load when there is no field yet (cold visit)', async () => {
			mockArtistStore.listTop.mockResolvedValue(ids('a', 10))

			await sut.reenter()

			expect(mockArtistStore.listTop).toHaveBeenCalled()
			expect(sut.field).toHaveLength(10)
		})
	})
})

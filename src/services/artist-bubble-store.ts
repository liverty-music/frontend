import { DI, IEventAggregator, ILogger, observable, resolve } from 'aurelia'

import type { Artist } from '../entities/artist'
import { detectCountryFromTimezone } from '../util/detect-country'
import { IArtistStore } from './artist-store'
import {
	capTo,
	dedupById,
	excludeFollowed,
	MAX_BUBBLES,
	SeenTracker,
} from './bubble-invariants'
import { SignedOut } from './events/signed-out'
import { IFollowStore } from './follow-store'

export const IArtistBubbleStore = DI.createInterface<IArtistBubbleStore>(
	'IArtistBubbleStore',
	(x) => x.singleton(ArtistBubbleStore),
)

export interface IArtistBubbleStore extends ArtistBubbleStore {}

/** Position a tap-added bubble spawns from (canvas coordinates). */
export interface Placement {
	x: number
	y: number
}

/** Which initial-load path the last `loadInitial` took, and with how many seeds. */
export interface InitialLoadInfo {
	path: 'top' | 'seed_similar'
	seedCount: number
}

/**
 * The single owner of the Discovery display FIELD — the authoritative
 * `Artist[]` set of artists currently on the canvas, and the SINGLE bubble-field
 * cache. Every other representation (the physics bodies) is a derived projection
 * of this field; nothing else holds authoritative membership. `ArtistStore`
 * keeps only the raw `listTop` SWR cache — the display field is not duplicated
 * there.
 *
 * "Bubble" in the name is this feature's ubiquitous language (`bubble-physics`,
 * ...). The store owns `Artist[]`, NOT physics bodies — those are reconciled by
 * the canvas from the field snapshot.
 *
 * It also owns the fetch orchestration folded out of the retired per-route
 * `BubbleManager` (initial load, seed-similar + top-up, reset, similar-on-
 * tap, replacement recovery) so fetch + invariants + state have one owner, and
 * applies the field invariants (exclude-followed + dedup + 50-cap) in exactly
 * one place (`setField` / `addAt`) — downstream consumers never re-apply them.
 *
 * App-lifetime DI singleton: its `field` survives the per-route component churn,
 * so it IS the in-session field cache (no second snapshot). Per-visit and
 * per-user state is reset explicitly (see `enterRoute` and `SignedOut`).
 */
export class ArtistBubbleStore {
	private static readonly SIMILAR_LIMIT_ON_TAP = 30
	private static readonly MAX_SEED_ARTISTS = 5
	// Below this many seed-similar results, top up the initial field with global
	// top artists so it stays full regardless of follow count.
	private static readonly SEED_SIMILAR_TARGET = 30
	// Re-entry keeps the in-session field intact as long as its data is at least
	// this full after removing artists followed while away; below it, the field is
	// topped up to this floor (never a wholesale re-roll). Kept under a healthy
	// field size (SEED_SIMILAR_TARGET) so a full field is preserved untouched.
	private static readonly DISPLAY_FLOOR = 30
	// Session-scoped freshness window for reusing the field on re-entry. Within
	// it, re-entry applies a non-destructive delta; past it, re-entry does a full
	// cold-style reload so recommendations refresh periodically. Distinct from the
	// raw listTop SWR staleTime (24h) — this governs field reuse, not the RPC cache.
	private static readonly FIELD_REUSE_TTL_MS = 15 * 60 * 1000

	private readonly artists = resolve(IArtistStore)
	private readonly followStore = resolve(IFollowStore)
	private readonly ea = resolve(IEventAggregator)
	private readonly logger = resolve(ILogger).scopeTo('ArtistBubbleStore')

	/**
	 * The display field: a frozen snapshot reassigned on every update. The canvas
	 * binds `artists.bind="field"`; a NEW reference guarantees `artistsChanged`
	 * fires deterministically (Aurelia's `[bindable]Changed` reacts to reference
	 * change, not in-place mutation).
	 */
	@observable public field: readonly Artist[] = []

	/**
	 * Spawn-origin hints for the ids most recently added by `addAt`, consumed by
	 * the canvas reconcile to animate a tap top-up outward from the tap point.
	 * Reassigned (with the field) so the canvas' `placements` binding updates
	 * before `artistsChanged` runs; empty for every non-tap update.
	 */
	@observable public pendingPlacements: ReadonlyMap<string, Placement> =
		new Map()

	/**
	 * Whether the route's last load failed and left the field with no artist to
	 * show. Any field put up since, ghosts of a new try included, ends it.
	 */
	@observable public loadFailed = false

	/**
	 * The path of the most recent `loadInitial`, set when it starts (before any
	 * artist is shown) so the cold-load reveal timing can report it.
	 */
	public lastInitialLoad: InitialLoadInfo | null = null

	// Cross-fetch dedup memory (shown/retired ids) — prevents a later top-up from
	// re-surfacing artists already displayed this session.
	private readonly seen = new SeenTracker()
	private country = detectCountryFromTimezone()
	// How many loads are running. The initial load and the re-entry refresh
	// refuse to start while any is; similar loads queue on each other.
	private activeLoads = 0
	private get isLoading(): boolean {
		return this.activeLoads > 0
	}
	// The last queued similar load; the next one starts after it ends.
	private similarQueue: Promise<unknown> = Promise.resolve()
	// The in-flight load that rebuilds the field from a snapshot (`loadInitial`,
	// or the re-entry refresh), so a tap waits for it: a tap's additions made
	// meanwhile would be overwritten by that snapshot when it commits.
	private fieldLoad: Promise<void> | null = null
	// Wall-clock (ms) of the last full field FETCH (loadInitial/reset) — NOT
	// bumped by a cache repaint or a re-entry delta, so freshness reflects when the
	// data was last fetched. Drives the re-entry reuse-vs-reload decision.
	private fieldBuiltAt = 0
	// Whether the route has shown the field in this document: its first display
	// is a cold visit (reveal timings), later ones are re-entries.
	private fieldShown = false

	constructor() {
		// A shared singleton must not leak one user's field/dedup memory to the
		// next visitor on the same browser. Clear on the same SignedOut event
		// FollowStore already handles.
		this.ea.subscribe(SignedOut, () => this.clear())
	}

	/**
	 * Per-visit reset run from the router `loading()` hook: re-detect the country
	 * for this entry. The field is intentionally NOT cleared — this app-singleton
	 * IS the single bubble-field cache, so its `field` persists across the route
	 * component churn and backs the instant re-entry paint. It is refreshed via a
	 * background `reenter` (non-destructive delta when fresh, full reload stale).
	 */
	public enterRoute(): void {
		this.country = detectCountryFromTimezone()
	}

	/**
	 * How many of the field's leading members the canvas shows, as it measured
	 * the bubble field's size (see `setDisplayCount`); the members after them
	 * wait in the field. The field and its fetches do not depend on it.
	 */
	@observable public displayCount = MAX_BUBBLES

	/** The canvas measured the bubble field: it shows `count` members. */
	public setDisplayCount(count: number): void {
		this.displayCount = count
	}

	/**
	 * Real artists the canvas shows: the real artists among the field's leading
	 * members up to the display count, ghosts not counted.
	 */
	public get shownArtistCount(): number {
		let real = 0
		for (const a of this.field.slice(0, this.displayCount)) {
			if (!a.isGhost) real++
		}
		return real
	}

	/**
	 * Prepare the field for a route entry (called synchronously from `loading()`).
	 * Cold visit (no real field yet) → ghost placeholders so the canvas is never
	 * blank while `loadInitial` fetches. Re-entry → re-apply the invariants to the
	 * persisted field so artists followed while away are dropped from the instant
	 * paint before the canvas re-attaches; the background `reenter` then applies
	 * the full non-destructive delta. Returns whether this is the field's first
	 * display in this document (a cold visit), including a field the start-up
	 * load (`prefetchInitial`) already built, which shows without ghosts. After
	 * a failed load the ghosts show again for the next try.
	 */
	public prepareEntry(): boolean {
		const first = !this.fieldShown
		this.fieldShown = true
		const real = this.realField()
		if (real.length === 0) {
			if (first || this.loadFailed) this.paintGhosts()
			else this.setField(real)
			return first
		}
		this.setField(real)
		return first
	}

	/**
	 * Start the initial load during app start-up, for an app opened on
	 * Discovery, so the field is built (or well under way) by the time the
	 * route shows it. Does nothing once the field has been shown or a load is
	 * running. `seedsFrom`, when given, replaces the follow list for choosing seeds (the
	 * list kept from the last start, before this session's list arrives); the
	 * field still drops the artists in the follow list when it is set.
	 */
	public prefetchInitial(seedsFrom?: readonly Artist[]): void {
		if (this.fieldShown || this.isLoading || this.realField().length > 0) {
			return
		}
		this.enterRoute()
		this.loadInitial(seedsFrom).catch((err: unknown) => {
			// The route joins this load or starts its own, and reports the failure.
			this.logger.warn('Start-up field load failed', { error: err })
		})
	}

	/**
	 * Cold-visit placeholder: fill the field with ghost bubbles so the canvas is
	 * never blank while `loadInitial` fetches. Ghosts bypass the invariants (they
	 * are not real artists and must not be tracked as seen).
	 */
	public paintGhosts(): void {
		this.commitField(makeGhostArtists(MAX_BUBBLES), new Map())
	}

	/**
	 * Load the initial field: global top artists when nothing is followed, else
	 * seed-similar from the followed artists topped up with top artists so the
	 * field stays full regardless of follow count. The result lives in `field`
	 * (this singleton is the cache). Joins a field load already running, so its
	 * failure reaches every caller that waits for the field.
	 *
	 * On a cold visit (the field holds ghosts) the seed-similar path reveals each
	 * seed's artists as it answers, in place of ghosts; the final field is the
	 * same as an all-at-once load.
	 */
	public async loadInitial(seedsFrom?: readonly Artist[]): Promise<void> {
		if (this.fieldLoad) return this.fieldLoad
		if (this.isLoading) {
			// A tap's similar load is running. It may bring the first artists of an
			// empty field; when it brings none, this load is still needed.
			if (this.realField().length > 0) return
			await this.similarQueue.catch(() => undefined)
			if (this.realField().length > 0) return
			return this.loadInitial(seedsFrom)
		}
		this.activeLoads++
		const run = this.runInitialLoad(seedsFrom)
		this.fieldLoad = run
		try {
			await run
		} finally {
			this.fieldLoad = null
			this.activeLoads--
		}
	}

	private async runInitialLoad(seedsFrom?: readonly Artist[]): Promise<void> {
		const followedArtists = [...(seedsFrom ?? this.followStore.followedArtists)]
		this.logger.info('Loading initial field', {
			country: this.country,
			followed: followedArtists.length,
		})
		this.seen.resetWith(followedArtists)

		const seeds = this.pickRandomSeeds(followedArtists)
		this.lastInitialLoad = {
			path: seeds.length === 0 ? 'top' : 'seed_similar',
			seedCount: seeds.length,
		}
		if (seeds.length === 0) {
			const raw = await this.artists.listTop(this.country, MAX_BUBBLES)
			this.setField(this.freshFrom(raw))
			this.fieldBuiltAt = Date.now()
			return
		}

		const similar = this.fetchSeedSimilar(seeds, (partial) =>
			this.revealPartial(partial),
		)
		// Request the top-up together with the seeds; it is used only if the
		// similar results turn out sparse. Mark it handled so an unused failure
		// is not reported as unhandled.
		const topUp = this.artists.listTop(this.country, MAX_BUBBLES)
		topUp.catch(() => undefined)

		let next = this.freshFrom(await similar)

		// Top up sparse seed-similar results with global top artists so the
		// field stays full (more follows → narrower similar lists → heavier
		// dedup). Similar artists keep priority; popular artists fill the rest.
		if (next.length < ArtistBubbleStore.SEED_SIMILAR_TARGET) {
			this.logger.info('Seed-similar sparse, topping up with top artists', {
				similarCount: next.length,
			})
			this.seen.trackAll(next)
			try {
				const top = await topUp
				next = capTo([...next, ...this.freshFrom(top)], MAX_BUBBLES)
			} catch (err) {
				// The similar artists did arrive. They are not on the field yet when
				// they answered before the route showed it.
				if (this.realField().length === 0) this.setField(next)
				throw err
			}
		}

		this.setField(next)
		this.fieldBuiltAt = Date.now()
	}

	/**
	 * Show the seed results answered so far in place of ghost placeholders.
	 * Applies the field invariants but leaves the seen-tracker untouched, so the
	 * final `setField` produces the same field as an all-at-once load.
	 */
	private revealPartial(answered: readonly Artist[]): void {
		// Only a cold visit's ghosts are replaced as seeds answer; a shown real
		// field (stale re-entry) or a field not shown yet waits for the result.
		if (!this.field.some((a) => a.isGhost)) return
		const real = capTo(this.freshFrom(answered), MAX_BUBBLES)
		if (real.length === 0) return
		const ghosts = makeGhostArtists(MAX_BUBBLES).slice(real.length)
		this.commitField([...real, ...ghosts], new Map())
	}

	/**
	 * Re-entry field refresh (router `loading()` background). Preserves the
	 * in-session field instead of re-rolling it: when the field's data is still
	 * fresh (within the reuse TTL), apply only a non-destructive delta — remove
	 * artists followed while away, and top up to the display floor ONLY if the
	 * field fell below it. When stale or empty, fall back to a full cold-style
	 * reload. This replaces the old unconditional wholesale background reload.
	 *
	 * When the load fails, the artists that did arrive stay, the ghosts still
	 * waiting for one leave, and the error is rethrown.
	 */
	public async reenter(): Promise<void> {
		try {
			await this.refreshOrReload()
		} catch (err) {
			this.setField(this.realField())
			this.loadFailed = this.field.length === 0
			throw err
		}
	}

	private async refreshOrReload(): Promise<void> {
		const real = this.realField()
		const fresh =
			real.length > 0 &&
			Date.now() - this.fieldBuiltAt < ArtistBubbleStore.FIELD_REUSE_TTL_MS
		if (!fresh) {
			await this.loadInitial()
			return
		}
		if (this.isLoading) return
		this.activeLoads++
		const run = this.refreshField(real)
		this.fieldLoad = run
		try {
			await run
		} finally {
			this.fieldLoad = null
			this.activeLoads--
		}
	}

	private async refreshField(real: Artist[]): Promise<void> {
		// Keep the visible field; drop only artists followed while away.
		let next = excludeFollowed(real, this.followStore.followedIds)
		// Top up ONLY when the field fell below the floor (e.g. follows thinned
		// it) — never a wholesale re-fetch that recomposes a healthy field.
		if (next.length < ArtistBubbleStore.DISPLAY_FLOOR) {
			this.logger.info('Re-entry field below floor, topping up', {
				count: next.length,
			})
			this.seen.trackAll(next)
			const top = await this.artists.listTop(this.country, MAX_BUBBLES)
			next = capTo(
				[...next, ...this.freshFrom(top)],
				ArtistBubbleStore.DISPLAY_FLOOR,
			)
		}
		this.seen.trackAll(next)
		this.commitField(next, new Map())
	}

	/**
	 * Reset the field to the global top artists, independent of follows (the
	 * reset control). Always the global-top path — never seed-similar.
	 */
	public async reset(): Promise<void> {
		this.logger.info('Loading top field', { country: this.country })
		// A fresh field: the dedup memory is cleared so previously seen artists
		// can come back.
		this.seen.resetWith(this.followStore.followedArtists)
		const raw = await this.artists.listTop(this.country, MAX_BUBBLES)
		this.setField(raw)
		this.fieldBuiltAt = Date.now()
	}

	/**
	 * Fetch similar artists for a tapped bubble and top up the field, animating
	 * the additions outward from the tap position. Falls back to top artists when
	 * similar is exhausted so the field refills instead of firing the
	 * "unavailable" snack. A tap during the initial load or the re-entry refresh waits for it first,
	 * and a tap while another tap's load runs waits for that one (rapid taps),
	 * so each tap brings its own artist's similar artists. Returns whether any
	 * bubble was added: false only when this load ran and found nothing.
	 */
	public loadSimilar(artistId: string, pos: Placement): Promise<boolean> {
		const run = this.similarQueue
			.catch(() => undefined)
			.then(() => this.runSimilarLoad(artistId, pos))
		this.similarQueue = run
		return run
	}

	private async runSimilarLoad(
		artistId: string,
		pos: Placement,
	): Promise<boolean> {
		while (this.fieldLoad) {
			await this.fieldLoad.catch(() => undefined)
		}
		this.activeLoads++
		try {
			const similar = await this.artists.listSimilar(
				artistId,
				ArtistBubbleStore.SIMILAR_LIMIT_ON_TAP,
			)
			let fresh = this.freshFrom(similar)

			if (fresh.length === 0) {
				// Similar exhausted: narrow the seen memory to the visible field and
				// refill from top artists.
				this.logger.info('Similar exhausted, loading replacement top artists')
				this.seen.resetWith(this.realField())
				const top = await this.artists.listTop(this.country, MAX_BUBBLES)
				fresh = this.freshFrom(top)
			}

			if (fresh.length === 0) return false

			const added = this.addAt(fresh, pos)
			return added.length > 0
		} finally {
			this.activeLoads--
		}
	}

	/**
	 * Top up the field with new candidates, animating them from `pos`. The
	 * candidates go first, so they are shown at once; the shown bubbles they
	 * push past the display count wait in the field behind them, and members
	 * past the cap leave from the end. Returns the artists actually added.
	 */
	public addAt(candidates: Artist[], pos?: Placement): Artist[] {
		const fresh = this.freshFrom(candidates)
		if (fresh.length === 0) return []
		this.seen.trackAll(fresh)
		return this.insertAt(fresh, pos)
	}

	/**
	 * Put a bubble back at `pos` after its follow was undone or refused. Unlike
	 * `addAt` it ignores the seen memory: the artist was on the field a moment
	 * ago, so it is always seen. An artist followed meanwhile stays off.
	 */
	public restore(artist: Artist, pos?: Placement): void {
		if (this.followStore.followedIds.has(artist.id)) return
		this.insertAt([artist], pos)
	}

	/**
	 * Put `fresh` first in the field. The field's order is display priority:
	 * the canvas shows its leading members, so the newcomers show at once and
	 * the shown bubbles they push past the display count (the earliest to have
	 * entered) fade out and wait behind them. Over the cap, members leave from
	 * the end.
	 */
	private insertAt(fresh: Artist[], pos?: Placement): Artist[] {
		const existing = this.realField()
		// dedup keeps the first occurrence, so an existing duplicate of a
		// newcomer moves to the front with it.
		const next = capTo(dedupById([...fresh, ...existing]), MAX_BUBBLES)

		const nextIds = new Set(next.map((n) => n.id))
		const added = fresh.filter((a) => nextIds.has(a.id))
		const placements = new Map<string, Placement>()
		if (pos) {
			for (const a of added) placements.set(a.id, pos)
		}
		this.commitField(next, placements)
		return added
	}

	/**
	 * Remove an artist from the field (e.g. after being followed). The canvas
	 * reconcile fades the corresponding body out.
	 */
	public remove(artistId: string): void {
		if (!this.field.some((a) => a.id === artistId)) return
		this.commitField(
			this.field.filter((a) => a.id !== artistId),
			new Map(),
		)
	}

	// --- Internals ---

	/**
	 * The ONLY full-replace field mutation: apply the invariants once (dedup +
	 * exclude-followed + tail-drop cap, keep-priority) and publish an immutable
	 * snapshot. Clears any pending tap placements.
	 */
	private setField(candidates: readonly Artist[]): void {
		const next = capTo(
			excludeFollowed(dedupById(candidates), this.followStore.followedIds),
			MAX_BUBBLES,
		)
		this.seen.trackAll(next)
		this.commitField(next, new Map())
	}

	/** Publish placements then the frozen field so the canvas sees both together. */
	private commitField(
		next: readonly Artist[],
		placements: ReadonlyMap<string, Placement>,
	): void {
		this.pendingPlacements = placements
		this.field = Object.freeze([...next])
		if (next.length > 0) this.loadFailed = false
	}

	/** Real (non-ghost) artists currently on the field. */
	private realField(): Artist[] {
		return this.field.filter((a) => !a.isGhost)
	}

	/** Unseen, unfollowed, intra-deduped candidates from a raw fetch. */
	private freshFrom(raw: readonly Artist[]): Artist[] {
		return dedupById(
			excludeFollowed(
				this.seen.filterUnseen(raw),
				this.followStore.followedIds,
			),
		)
	}

	/**
	 * Similar artists of every seed, taken in turn: the first of each seed,
	 * then the second of each, and so on, so the leading members the canvas
	 * shows come from every seed. Every seed is asked for an even share of the
	 * field's cap, whatever the screen. `onPartial`, when given, receives the
	 * results answered so far, in the same order, each time a seed answers. A
	 * failed seed contributes nothing.
	 */
	private async fetchSeedSimilar(
		seeds: Artist[],
		onPartial?: (answered: Artist[]) => void,
	): Promise<Artist[]> {
		const limitPerSeed = Math.floor(MAX_BUBBLES / seeds.length)
		this.logger.info('Fetching seed-similar artists', {
			seedCount: seeds.length,
			limitPerSeed,
		})
		const results: (Artist[] | undefined)[] = seeds.map(() => undefined)
		await Promise.all(
			seeds.map((seed, i) =>
				this.artists
					.listSimilar(seed.id, limitPerSeed)
					.catch((err) => {
						this.logger.warn('Seed similar fetch failed', {
							seed: seed.name,
							error: err,
						})
						return [] as Artist[]
					})
					.then((list) => {
						results[i] = list
						onPartial?.(interleave(results))
					}),
			),
		)
		return interleave(results)
	}

	private pickRandomSeeds(followedArtists: Artist[]): Artist[] {
		const max = ArtistBubbleStore.MAX_SEED_ARTISTS
		if (followedArtists.length <= max) return [...followedArtists]
		const shuffled = [...followedArtists]
		for (let i = shuffled.length - 1; i > 0; i--) {
			const j = Math.floor(Math.random() * (i + 1))
			;[shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]]
		}
		return shuffled.slice(0, max)
	}

	/** Clear all per-user/per-visit state (sign-out). */
	private clear(): void {
		this.seen.clear()
		this.country = detectCountryFromTimezone()
		this.fieldBuiltAt = 0
		this.fieldShown = false
		this.lastInitialLoad = null
		this.loadFailed = false
		this.commitField([], new Map())
		this.logger.info('Bubble field cleared')
	}
}

/**
 * The seeds' lists taken in turn: the first artist of each list, then the
 * second of each, and so on. A list not answered yet counts as empty.
 */
export function interleave(
	lists: readonly (readonly Artist[] | undefined)[],
): Artist[] {
	const out: Artist[] = []
	const longest = Math.max(0, ...lists.map((l) => l?.length ?? 0))
	for (let k = 0; k < longest; k++) {
		for (const list of lists) {
			if (list && k < list.length) out.push(list[k])
		}
	}
	return out
}

/** Create N placeholder ghost artists for the pre-load skeleton. */
function makeGhostArtists(count: number): Artist[] {
	return Array.from({ length: count }, (_, i) => ({
		id: `__ghost__${i}`,
		name: '',
		mbid: '',
		isGhost: true as const,
	}))
}

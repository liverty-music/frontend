import { DI, IEventAggregator, ILogger, observable, resolve } from 'aurelia'

import { dateKey } from '../../shared/lib/zoned-time/zoned-time'
import type {
	CalendarDate,
	ProximityGroup,
	ResolvedConcert,
} from '../adapter/rpc/client/concert-client'
import { IConcertRpcClient } from '../adapter/rpc/clients'
import { artistFrom } from '../adapter/rpc/mapper/artist-mapper'
import { loadFollows, loadHome } from '../adapter/storage/guest-storage'
import { artistHue } from '../adapter/view/artist-colors'
import { codeToHome, displayName } from '../constants/iso3166'
import type { Artist } from '../entities/artist'
import {
	type Concert,
	type DateGroup,
	type HypeLevel,
	isHypeMatched,
	type JourneyStatus,
	type LaneType,
	type TimetableAnchor,
} from '../entities/concert'
import { DEFAULT_HYPE, type Hype } from '../entities/follow'
import { todayAtVenue } from '../lib/time-format/time-format'
import { IAuthService } from './auth-service'
import { CachedResource } from './cache/cached-resource'
import { HomeChanged } from './events/home-changed'
import { SignedOut } from './events/signed-out'
import { IUserStore } from './user-store'

export type { ProximityGroup, ResolvedConcert }

interface ProximityInput {
	artistIds: readonly string[]
	countryCode: string
	level1: string
}

export const IConcertStore = DI.createInterface<IConcertStore>(
	'IConcertStore',
	(x) => x.singleton(ConcertStore),
)

export interface IConcertStore extends ConcertStore {}

export class ConcertStore {
	private readonly logger = resolve(ILogger).scopeTo('ConcertStore')
	private readonly authService = resolve(IAuthService)
	private readonly rpcClient = resolve(IConcertRpcClient)
	private readonly userStore = resolve(IUserStore)

	// The follower-concert list caching (was a bespoke in-store 24h TTL).
	// listFollowed serves the cached value; route follow/unfollow/setHype
	// invalidate through it; PWA resume forces a background revalidation. Route
	// entry reads the cache without forcing a refetch: concert data changes only a
	// few times a day, so the 24h stale window plus resume keeps it fresh enough.
	// Keyed by the `from` lower bound so switching between the today-onward default
	// and a past date does not serve a stale set (each date window caches
	// independently). A follow-set change clears every date-window key at once via
	// invalidateFollowerCache().
	private readonly followerConcerts = new CachedResource<
		CalendarDate | undefined,
		ProximityGroup[]
	>(
		(from) => followerKey(from),
		(from, signal) => this.rpcClient.listFollowed(from, signal),
	)

	// The timetable the timetable last rendered, with the scroll place the fan
	// left it at. Stored here (not on TimetableRoute) because TimetableRoute is
	// re-instantiated on every navigation: on re-entry it is painted at once (no
	// spinner) and a background refresh then replaces it. It is valid only for
	// the timetable inputs it was built from (home area, date window), named by
	// `key`; any other key reads nothing. It is also drawn from the fan's follows
	// and levels: FollowStore drops it (forgetRendered) whenever those change, a
	// choice still being saved included, so it never paints an old level.
	private rendered: RenderedTimetable | null = null

	// Guest / preview proximity list, keyed by the sorted artist-id set plus
	// country + level-1 area, so a changed follow set produces a new key (no
	// write-side invalidation needed).
	private readonly proximityConcerts = new CachedResource<
		ProximityInput,
		ProximityGroup[]
	>(
		({ artistIds, countryCode, level1 }) =>
			proximityKey(artistIds, countryCode, level1),
		({ artistIds, countryCode, level1 }, signal) =>
			this.rpcClient.listByArtists([...artistIds], countryCode, level1, signal),
	)

	@observable public artistsWithConcerts = new Set<string>()

	constructor() {
		// Sign-out and account switch: drop every concert list and view state
		// read for the previous account (design D15 of unify-ticket-sales).
		const ea = resolve(IEventAggregator)
		ea.subscribe(SignedOut, () => this.clear())
		// The server places concerts in lanes by their distance from the home,
		// and the follower lists are cached by date only: a new home makes them
		// stale.
		ea.subscribe(HomeChanged, () => this.invalidateFollowerCache())
	}

	/** Forget every cached concert list and the timetable's view state. */
	public clear(): void {
		this.invalidateFollowerCache()
		this.proximityConcerts.clear()
		this.artistsWithConcerts = new Set<string>()
	}

	public get artistsWithConcertsCount(): number {
		return this.artistsWithConcerts.size
	}

	/**
	 * Add an artist to the set of artists with known concerts.
	 * Triggers Aurelia observation for the coach mark getter.
	 */
	public addArtistWithConcerts(artistId: string): void {
		this.artistsWithConcerts = new Set([...this.artistsWithConcerts, artistId])
	}

	// --- Existing RPC methods ---

	public async listByArtist(
		artistId: string,
		signal?: AbortSignal,
	): Promise<ResolvedConcert[]> {
		return this.rpcClient.listByArtist(artistId, signal)
	}

	/**
	 * The follower-scoped concert list (authenticated) or the guest proximity
	 * list. Authenticated reads are served stale-while-revalidate from the shared
	 * primitive (24h stale window). A stale hit paints instantly and refreshes in
	 * the background; PWA resume forces a refresh via {@link revalidateFollower}.
	 */
	public async listFollowed(
		from?: CalendarDate,
		signal?: AbortSignal,
	): Promise<ProximityGroup[]> {
		if (!this.authService.isAuthenticated) {
			return onOrAfter(await this.listFollowedGuest(signal), from)
		}
		return cutDefaultView(await this.followerConcerts.read(from, signal), from)
	}

	/**
	 * Force a background refresh of the follower-concert list (authenticated) or
	 * the guest proximity list, regardless of staleness, and return the fresh
	 * value. Called on PWA resume so a long-lived session refreshes without a
	 * manual reload. Runs as a forced background refresh, so it takes no
	 * `AbortSignal`.
	 */
	public async revalidateFollower(
		from?: CalendarDate,
	): Promise<ProximityGroup[]> {
		if (!this.authService.isAuthenticated) {
			// Guests read via proximity; force-refresh that same key so resume
			// actually refreshes instead of serving the still-fresh cached value.
			const input = this.guestProximityInput()
			return input
				? onOrAfter(await this.proximityConcerts.revalidate(input), from)
				: []
		}
		return cutDefaultView(await this.followerConcerts.revalidate(from), from)
	}

	/** The last rendered concert groups for these inputs, or null. */
	public peekDateGroups(key: string): DateGroup[] | null {
		return this.rendered?.key === key ? this.rendered.groups : null
	}

	/**
	 * Keep the latest rendered groups for the next TimetableRoute instance. The
	 * scroll place survives only a refresh of the same timetable: against a
	 * different one it would land somewhere arbitrary.
	 */
	public setDateGroups(key: string, groups: DateGroup[]): void {
		const anchor = this.rendered?.key === key ? this.rendered.anchor : null
		this.rendered = { key, groups, anchor }
	}

	/**
	 * Where the fan left this timetable, so returning to the timetable puts them
	 * back there instead of at the top.
	 */
	public timetableAnchor(key: string): TimetableAnchor | null {
		return this.rendered?.key === key ? this.rendered.anchor : null
	}

	public saveTimetableAnchor(
		key: string,
		anchor: TimetableAnchor | null,
	): void {
		if (this.rendered?.key === key) this.rendered.anchor = anchor
	}

	/**
	 * Drop the last rendered timetable, whose artists or highlights no longer
	 * match the follows. The concert lists stay: only an accepted choice changes
	 * what the server lists.
	 */
	public forgetRendered(): void {
		this.rendered = null
	}

	public invalidateFollowerCache(): void {
		// A follow-set change invalidates every date-window variant, so clear all
		// keys, not just the today-onward one.
		this.followerConcerts.clear()
		this.forgetRendered()
	}

	public async listByArtists(
		artistIds: readonly string[],
		countryCode: string,
		level1: string,
		signal?: AbortSignal,
	): Promise<ProximityGroup[]> {
		return this.proximityConcerts.read(
			{ artistIds, countryCode, level1 },
			signal,
		)
	}

	/**
	 * The "the Concerts view" concert list: every catalog concert HOME/NEARBY to
	 * an area (its first-level Area code) within a date range. Unlike the follower/artist
	 * paths this is not cached here — the Timetable route owns a route-local cache
	 * keyed by (area, date range) so it stays separate from the My Timetable cache.
	 */
	public async listByLocation(
		adminArea: string,
		from: CalendarDate,
		to: CalendarDate,
		signal?: AbortSignal,
	): Promise<ProximityGroup[]> {
		return this.rpcClient.listByLocation(adminArea, from, to, signal)
	}

	/**
	 * Convert the Concerts view ProximityGroup[] into DateGroup[], resolving each card's
	 * artist identity from the concert's OWN artists.
	 *
	 * Matching follows the timetable: a card resolves to the first performer
	 * the fan follows, carrying the fan's hype level (`hypeByArtist`, from
	 * `FollowService.List` or the guest's device). The concerts belong to
	 * arbitrary catalog artists, mostly not followed, so a bill on which the
	 * fan follows nobody falls back to its first performer at `watch`, which no
	 * lane matches, and its name renders. The journey map shows the
	 * timetable's journey badges.
	 */
	public toDateGroupsForLocation(
		groups: ProximityGroup[],
		hypeByArtist: ReadonlyMap<string, Hype> = new Map(),
		journeyMap: Map<string, JourneyStatus> = new Map(),
		purchasedMap: Map<string, number> = new Map(),
	): DateGroup[] {
		const followed = new Map<string, { artist: Artist; hype: Hype }>()
		const everyone = new Map<string, { artist: Artist; hype: Hype }>()
		for (const g of groups) {
			for (const c of [...g.home, ...g.nearby, ...g.away]) {
				for (const p of c.artists) {
					const id = p.id?.value
					if (!id || everyone.has(id)) continue
					// The whole performer: the concert sheet shows its hero.
					const artist = artistFrom(p)
					everyone.set(id, { artist, hype: 'watch' })
					const hype = hypeByArtist.get(id)
					if (hype) followed.set(id, { artist, hype })
				}
			}
		}
		return this.toDateGroups(
			groups,
			followed,
			journeyMap,
			purchasedMap,
			everyone,
		)
	}

	/**
	 * Convert ProximityGroup[] into DateGroup[] for rendering.
	 * Shared by timetable-route (authenticated) and welcome-route (preview).
	 */
	public toDateGroups(
		groups: ProximityGroup[],
		artistMap: ReadonlyMap<string, { artist: Artist; hype: Hype }>,
		journeyMap: Map<string, JourneyStatus> = new Map(),
		purchasedMap: Map<string, number> = new Map(),
		/** Performers to fall back on when no performer is in `artistMap`. */
		fallbackMap?: ReadonlyMap<string, { artist: Artist; hype: Hype }>,
	): DateGroup[] {
		let lastMonthKey = ''
		return groups.map((g) => {
			const group = this.protoGroupToDateGroup(
				g,
				artistMap,
				journeyMap,
				purchasedMap,
				fallbackMap,
			)
			const monthKey = group.dateKey.slice(0, 7) // "2026-07"
			const isFirstOfMonth = monthKey !== '' && monthKey !== lastMonthKey
			if (isFirstOfMonth) lastMonthKey = monthKey
			return { ...group, isFirstOfMonth }
		})
	}

	// --- Private ---

	private protoGroupToDateGroup(
		group: ProximityGroup,
		artistMap: ReadonlyMap<string, { artist: Artist; hype: Hype }>,
		journeyMap: Map<string, JourneyStatus>,
		purchasedMap: Map<string, number>,
		fallbackMap?: ReadonlyMap<string, { artist: Artist; hype: Hype }>,
	): DateGroup {
		// Same zero-component guard concertFrom applies to per-concert
		// dates — a proto3-defaulted ProximityGroup.date with any zero
		// field would roll `new Date(2026, -1, 15)` to 2025-12-15 and
		// produce a malformed `2026-00-15` dateKey, silently
		// misbucketing the whole group. Treat any zero component as
		// unpopulated: an empty key.
		const rawLd = group.date?.value
		const ld =
			rawLd && rawLd.year !== 0 && rawLd.month !== 0 && rawLd.day !== 0
				? rawLd
				: undefined
		const dateKey = ld
			? `${ld.year}-${String(ld.month).padStart(2, '0')}-${String(ld.day).padStart(2, '0')}`
			: ''

		// unresolved collects concerts whose performers don't resolve in
		// artistMap so we can emit a single batched warn at the end of
		// this group instead of one per concert. A systematic mismatch
		// (wrong ID namespace, schema-skew rollout window) could produce
		// O(N) entries per page load and flood any remote log sink or
		// OTEL exporter; one entry per call with the full list is equally
		// actionable but bounded.
		//
		// Each entry carries the lane the failure originated in so on-call
		// can distinguish "all failures in away" (proximity-based, often
		// expected) from "failures in home" (followed-artist mismatch,
		// suspicious). Dedup keys on `${id}|${lane}` rather than id alone:
		// a backend bug echoing the same concert proto across lanes is
		// itself useful diagnostic signal (one entry per lane it appeared
		// in), and within-lane re-pushes from the flatMap (impossible
		// today but cheap to defend) still collapse to one entry.
		const unresolved: Array<{ id: string; lane: LaneType }> = []
		const unresolvedSeen = new Set<string>()
		const convert = (concerts: ResolvedConcert[], lane: LaneType) =>
			concerts.flatMap((c) => {
				// A concert can have several performing artists. For
				// follower-based listing the user may follow any
				// performer on the bill, not necessarily the headliner — a
				// festival concert can return with the followed support act
				// as performers[1+], so probe every performer and pick the
				// first one that resolves against the user's artistMap. The
				// resolved entry's Artist (with its id) is then forwarded to
				// concertFrom so the entity's artistId / artistName / artist
				// fields stay internally consistent. When no Artist is
				// resolved all three fields are left blank (no headliner
				// fallback — leaving all three fields empty keeps artistId /
				// artistName / artist internally consistent; a partial fill
				// (e.g. artistId from headliner while name is blank) would
				// silently break timetable filters and card rendering).
				// Tiebreaker note: when the user follows multiple
				// performers on the same bill (e.g. both the headliner
				// and a support act), the FIRST matched performer wins —
				// the loop breaks on the first hit. Order is whatever
				// the backend serialised in `artistIds`, which is the
				// billing/series order today. A more nuanced policy
				// (e.g. "highest hype tier wins") would require ranking
				// candidates instead of breaking on first match; intent
				// today is "first listed performer the user follows = the
				// primary identity for this card", consistent with the
				// timetable's single-artist-per-row model.
				let entry: { artist: Artist; hype: Hype } | undefined
				let performer: (typeof c.artists)[number] | undefined
				for (const p of c.artists) {
					// Skip performers whose id is missing/empty — otherwise an
					// `artistMap.get('')` would spuriously resolve if any
					// followed artist happens to be stored under a blank key
					// (a backend bug, but cheap to defend against here).
					const candidate = p.id?.value
					if (!candidate) continue
					const candidateEntry = artistMap.get(candidate)
					if (candidateEntry) {
						entry = candidateEntry
						performer = p
						break
					}
				}
				if (!entry && fallbackMap) {
					// Nobody on the bill is in the map (the Concerts view: nobody
					// followed): the first listed performer names the card.
					const first = c.artists.find((p) => p.id?.value)?.id?.value
					entry = first ? fallbackMap.get(first) : undefined
				}
				if (!entry) {
					// Skip blank ids — a `''` entry is indistinguishable
					// from "one more unresolved" and gives on-call nothing
					// to grep for. Dedup by (id, lane) so a concert echoed
					// across lanes (a backend bug) emits one entry per lane
					// it appeared in (useful signal) instead of collapsing
					// to whichever lane the flatMap reached first. The
					// concert itself is still processed by concertFrom
					// below; only the diagnostic entry is deduped.
					const concertId = c.event.id?.value
					if (concertId) {
						const key = `${concertId}|${lane}`
						if (!unresolvedSeen.has(key)) {
							unresolvedSeen.add(key)
							unresolved.push({ id: concertId, lane })
						}
					}
				}
				// The response's performer carries the images of today. The
				// entry's artist may be a guest's copy from the day of the follow,
				// or the welcome preview's bare name.
				const fanart = performer?.fanart && artistFrom(performer).fanart
				const artist =
					entry && fanart ? { ...entry.artist, fanart } : entry?.artist
				const hypeLevel: HypeLevel = entry?.hype ?? DEFAULT_HYPE
				const event = concertFrom(
					c,
					entry?.artist.name ?? '',
					hypeLevel,
					isHypeMatched(hypeLevel, lane),
					artist,
					this.userStore.currentLanguage,
				)
				if (!event) return []
				event.lane = lane
				const eventId = c.event.id?.value
				if (eventId) {
					// A first-party concert shows what the fan bought, not the
					// self-reported journey.
					if (event.isFirstParty) {
						event.purchasedTicketCount = purchasedMap.get(eventId) ?? 0
					} else {
						event.journeyStatus = journeyMap.get(eventId)
					}
				}
				return [event]
			})

		const result = {
			dateKey,
			isFirstOfMonth: false,
			home: convert(group.home, 'home'),
			nearby: convert(group.nearby, 'nearby'),
			away: convert(group.away, 'away'),
		}
		if (unresolved.length > 0) {
			// Single batched warn per group; backend ListFollowed SHOULD
			// only return concerts that feature a followed artist, so any
			// non-empty list here is a real signal (ID-format mismatch or
			// schema-skew rollout). Use the scoped Aurelia logger so the
			// entry flows through whatever log sink / OpenTelemetry
			// exporter the class is configured with.
			this.logger.warn(
				'some concerts had no performer resolved against followedArtists; they will either render with empty artist context or be dropped entirely by concertFrom (e.g. a zero-component localDate)',
				{
					count: unresolved.length,
					concertIds: unresolved.map((u) => u.id),
					lanes: unresolved.map((u) => u.lane),
					dateKey,
				},
			)
		}
		return result
	}

	private async listFollowedGuest(
		signal?: AbortSignal,
	): Promise<ProximityGroup[]> {
		const input = this.guestProximityInput()
		this.logger.info('Guest: listing concerts with proximity', {
			count: input?.artistIds.length ?? 0,
		})
		if (!input) return []
		return this.listByArtists(
			input.artistIds,
			input.countryCode,
			input.level1,
			signal,
		)
	}

	/**
	 * Resolve the guest proximity inputs (followed artist ids + home area) from
	 * the localStorage adapter. Both are persisted synchronously by their
	 * @observable owners (FollowStore for follows, UserStore for home) on every
	 * write, so the adapter read reflects the latest value without a DI dependency
	 * on those stores — which would form a resolution cycle (FollowStore →
	 * ConcertStore). Returns null when the guest has no follows or no home yet.
	 */
	private guestProximityInput(): ProximityInput | null {
		const follows = loadFollows()
		const homeCode = loadHome()
		if (follows.length === 0 || !homeCode) return null
		const { countryCode, level1 } = codeToHome(homeCode)
		return {
			artistIds: follows.map((a) => a.artist.id),
			countryCode,
			level1,
		}
	}
}

/**
 * Keep the groups the authenticated `ListFollowed` would return. With `from`,
 * the groups whose date is on or after it. Without `from`, the concerts on or
 * after the current date at their own Venue, which is what the server applies
 * to its default view: a show in London is not dropped while it is still that
 * day there. `ListByArtists`, which the guest timetable reads, returns every
 * date and has no `from`, so the guest result is cut here, after the cache. A
 * group with no date passes through untouched.
 */
function onOrAfter(
	groups: ProximityGroup[],
	from?: CalendarDate,
	now: Date = new Date(),
): ProximityGroup[] {
	if (!from) {
		const upcoming = (concerts: ResolvedConcert[]) =>
			concerts.filter((c) => {
				const d = c.event.localDate?.value
				if (!d) return true
				return dateKey(d) >= todayAtVenue(c.event.venue?.timeZone?.value, now)
			})
		return groups.flatMap((g) => {
			if (!g.date?.value) return [g]
			const next = {
				...g,
				home: upcoming(g.home),
				nearby: upcoming(g.nearby),
				away: upcoming(g.away),
			}
			return next.home.length + next.nearby.length + next.away.length > 0
				? [next]
				: []
		})
	}
	const bound = from.year * 10000 + from.month * 100 + from.day
	return groups.filter((g) => {
		const d = g.date?.value
		if (!d) return true
		return d.year * 10000 + d.month * 100 + d.day >= bound
	})
}

/**
 * The default view of the signed-in list, cut once more at each Venue's
 * current date: the server applied it when the list was read, and a cached
 * list outlives the day it was read on. A list read with `from` stays as the
 * server answered it.
 */
function cutDefaultView(
	groups: ProximityGroup[],
	from?: CalendarDate,
): ProximityGroup[] {
	return from ? groups : onOrAfter(groups)
}

/**
 * Complete cache key for `listByArtists`: the sorted artist-id set plus
 * country and level-1 area. Sorting makes the key order-independent so the same
 * follow set always hits the same entry; a changed follow set (or area) yields a
 * new key, which is why this path needs no write-side invalidation.
 */
function proximityKey(
	artistIds: readonly string[],
	countryCode: string,
	level1: string,
): string {
	return `${artistIds.toSorted().join(',')}|${countryCode}|${level1}`
}

/**
 * Cache key for `listFollowed`, incorporating the `from` lower bound so the
 * today-onward default and any past/future date window each cache under their
 * own entry. An absent `from` keeps the bare `listFollowed` key (the server's
 * today-onward default).
 */
/** The rendered timetable, the inputs it was built from, and its scroll place. */
interface RenderedTimetable {
	key: string
	groups: DateGroup[]
	anchor: TimetableAnchor | null
}

function followerKey(from?: CalendarDate): string {
	if (!from) return 'listFollowed'
	const m = String(from.month).padStart(2, '0')
	const d = String(from.day).padStart(2, '0')
	return `listFollowed|${from.year}-${m}-${d}`
}

/**
 * Map a resolved Concert to a Concert UI entity.
 *
 * Returns null when the proto has no usable local date (missing or any
 * zero component — a proto3-defaulted field with month=0 would roll
 * `new Date(2026, -1, 15)` to 2025-12-15 and misbucket the concert).
 *
 * `artistId` uses `||` (not `??`) so an empty-string Artist.id is treated
 * the same as absent, keeping the artistId / artistName / artist trio
 * symmetric: all populated or all empty.
 */
function concertFrom(
	concert: ResolvedConcert,
	artistName: string,
	hypeLevel: HypeLevel,
	matched: boolean,
	artist?: Artist,
	lang = 'en',
): Concert | null {
	const proto = concert.event
	const localDate = proto.localDate?.value
	if (!localDate) return null
	if (localDate.year === 0 || localDate.month === 0 || localDate.day === 0) {
		return null
	}

	const jsDate = new Date(localDate.year, localDate.month - 1, localDate.day)

	// Wall-clock times at the Venue, read in its time zone: never the device's.
	const startTime = proto.startTime?.value
		? timeOfDayString(proto.startTime.value)
		: ''
	const openTime = proto.openTime?.value
		? timeOfDayString(proto.openTime.value)
		: undefined

	const venueName = resolveVenueName(
		proto.venue?.name?.value,
		proto.listedVenueName?.value,
		lang,
	)
	const adminArea = proto.venue?.adminArea?.value
	const locationLabel = adminArea
		? displayName(adminArea, lang === 'ja' ? 'ja' : 'en')
		: ''

	// The response carries the Series of every Concert it returns; the `?.`
	// chain only guards against a response that omits it.
	const series = concert.series
	return {
		id: proto.id?.value ?? '',
		artistName,
		artistId: artist?.id || '',
		performers: concert.artists.flatMap((p) =>
			p.name?.value ? [{ id: p.id?.value ?? '', name: p.name.value }] : [],
		),
		venueName,
		locationLabel,
		date: jsDate,
		startTime,
		openTime,
		timeZone: proto.venue?.timeZone?.value || undefined,
		title: series?.title?.value ?? '',
		sourceUrl: series?.sourceUrl?.value ?? '',
		isFirstParty: !!series?.organizerId?.value,
		hypeLevel,
		matched,
		artistHue: artistHue(artistName),
		artist,
	}
}

// resolveVenueName picks the venue display name based on the viewer's language.
// Japanese users prefer listed_venue_name (scraped from the official Japanese site);
// English users prefer venue.name (Google Places canonical). Each direction falls
// back to the other field when the preferred field is absent.
function resolveVenueName(
	venueName: string | undefined,
	listedVenueName: string | undefined,
	lang = 'en',
): string {
	if (lang === 'ja') {
		return listedVenueName || venueName || ''
	}
	return venueName || listedVenueName || ''
}

function timeOfDayString(time: { hours: number; minutes: number }): string {
	return `${String(time.hours).padStart(2, '0')}:${String(time.minutes).padStart(2, '0')}`
}

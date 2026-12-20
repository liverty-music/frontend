import type { Artist } from './artist'

/** Lane type for proximity-based grouping on the timetable. */
export type LaneType = 'home' | 'nearby' | 'away'

/** Hype level determining which lanes an artist's concerts appear matched in. */
export type HypeLevel = 'watch' | 'home' | 'nearby' | 'away'

/** Ticket journey status reflecting where the user is in the ticket acquisition flow. */
export type JourneyStatus = 'tracking' | 'applied' | 'lost' | 'unpaid' | 'paid'

/** An artist performing at a concert. */
export interface Performer {
	id: string
	name: string
}

/**
 * A concert event displayed on the timetable.
 * @source proto/liverty_music/rpc/concert/v1/concert_service.proto — Concert
 */
export interface Concert {
	// --- mapped from proto ---
	id: string
	artistName: string
	artistId: string
	/** Every performing artist, in billing order. */
	performers: Performer[]
	venueName: string
	locationLabel: string
	date: Date
	/** The start time at the Venue as `HH:mm`, read in `timeZone`; '' when not announced. */
	startTime: string
	/** The open time at the Venue as `HH:mm`. */
	openTime?: string
	/** The Venue's IANA time zone; absent for a Venue stored before zones were recorded. */
	timeZone?: string
	title: string
	sourceUrl: string
	/**
	 * True when the concert's Series belongs to an Organizer (it carries an
	 * organizer id). A first-party concert has a public concert page
	 * (`/concerts/:id`) and shows the purchased badge instead of a journey badge.
	 */
	isFirstParty: boolean

	// --- UI-only ---
	hypeLevel: HypeLevel
	matched: boolean
	/**
	 * The proximity lane the concert was listed in: on the Timetable the
	 * distance from the fan's home, in the Concerts view the distance from
	 * the browsed area.
	 */
	lane?: LaneType
	/**
	 * The artist's colour identity as an OKLCH hue (0–359), derived from the
	 * artist name. Computed once when the concert is built, so a card hands it
	 * to CSS as data instead of hashing the name while it renders.
	 */
	artistHue: number
	artist?: Artist
	journeyStatus?: JourneyStatus
	/**
	 * Issued tickets the signed-in fan holds for this concert. Set only on a
	 * first-party concert; drives its purchased badge.
	 */
	purchasedTicketCount?: number
}

/** A group of concerts for a single date, split by proximity lane. */
export interface DateGroup {
	label: string
	dateKey: string
	/** True when this group is the first entry for its month (drives separator rendering). */
	isFirstOfMonth: boolean
	/** Formatted month label shown in the separator, e.g. "2026年7月". Empty when !isFirstOfMonth. */
	monthSeparatorLabel: string
	home: Concert[]
	nearby: Concert[]
	away: Concert[]
}

/** Ordinal ranking of hype levels (higher = willing to travel farther). */
export const HYPE_ORDER: Record<HypeLevel, number> = {
	watch: 0,
	home: 1,
	nearby: 2,
	away: 3,
}

/** Ordinal ranking of proximity lanes. */
export const LANE_ORDER: Record<LaneType, number> = {
	home: 1,
	nearby: 2,
	away: 3,
}

/**
 * Determine whether a hype level qualifies a concert for display in a lane.
 * A hype level matches a lane when its ordinal is >= the lane's ordinal.
 */
export function isHypeMatched(hype: HypeLevel, lane: LaneType): boolean {
	return HYPE_ORDER[hype] >= LANE_ORDER[lane]
}

/**
 * Where the fan was in the timetable, expressed as the date group at the top of
 * the viewport rather than a pixel offset.
 *
 * A pixel offset cannot survive navigation here: the timetable builds only a
 * window of dates, and on return that window starts at the remembered date, so
 * the dates above it are not built and a pixel value would count past a
 * different set of groups. Naming the date is independent of what is built
 * around it.
 */
export interface TimetableAnchor {
	/** `dateKey` of the group that was at the top edge. */
	dateKey: string
	/**
	 * How far the fan had scrolled into that group, in pixels; negative when
	 * what comes before it (the prompt card) still showed above it.
	 */
	offset: number
}

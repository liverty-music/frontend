/**
 * Which concerts the live lineup images show (timetable "The live lineup
 * images"): the upcoming concerts of one year that the fan's Ticket Journey
 * marks as one they plan to attend. Timetable's filters play no part, so the
 * concerts are selected from the unfiltered date groups.
 */
import { artistHue } from '../../../adapter/view/artist-colors'
import type {
	Concert,
	DateGroup,
	JourneyStatus,
	Performer,
} from '../../../entities/concert'
import type { Hype } from '../../../entities/follow'
import {
	eventDateKey,
	todayAtVenue,
} from '../../../lib/time-format/time-format'

/**
 * The stubs that make a poster: with fewer concerts in the live lineup, the
 * share action offers tickets to tear.
 */
export const STUB_COUNT = 3

/** The most concerts the images show. */
export const LINEUP_LIMIT = 12

/** The level an artist is drawn at; one at Watch is drawn as one at Home. */
export type LineupLevel = Exclude<Hype, 'watch'>

export interface LineupConcert {
	artist: string
	/** The artist's colour identity, a hue (0–359). */
	hue: number
	level: LineupLevel
	/** Paid, drawn solid; otherwise still chasing the ticket, drawn in outline. */
	paid: boolean
	/** The concert's calendar date at its venue. */
	month: number
	day: number
	venue: string
}

export interface LiveLineup {
	year: number
	/** Paid first, the soonest first among each. */
	concerts: LineupConcert[]
	/** Concerts the images leave out. */
	more: number
}

/** The current year in Japan, or the next one in December. */
export function lineupYear(now: Date = new Date()): number {
	// `YYYY-MM-DD`
	const [year, month] = todayAtVenue('Asia/Tokyo', now).split('-').map(Number)
	return month === 12 ? year + 1 : year
}

const PLANNED: ReadonlySet<JourneyStatus> = new Set([
	'paid',
	'tracking',
	'applied',
	'unpaid',
])

const HYPE_RANK: Record<Hype, number> = {
	watch: 0,
	home: 1,
	nearby: 2,
	away: 3,
}

/**
 * The performer a concert is listed under: the one the fan follows at the
 * highest hype level, the earliest in display order among equals (the rule a
 * Notification uses).
 */
function headliner(
	performers: readonly Performer[],
	follows: ReadonlyMap<string, Hype>,
): { performer: Performer; hype: Hype } | undefined {
	let best: { performer: Performer; hype: Hype } | undefined
	for (const performer of performers) {
		const hype = follows.get(performer.id)
		if (!hype) continue
		if (!best || HYPE_RANK[hype] > HYPE_RANK[best.hype]) {
			best = { performer, hype }
		}
	}
	return best
}

/**
 * Whether `groups` hold a concert still to come: one is until its date has
 * passed at its venue.
 */
export function hasUpcomingConcert(
	groups: readonly DateGroup[],
	now: Date = new Date(),
): boolean {
	return groups.some((group) =>
		[...group.home, ...group.nearby, ...group.away].some(
			(concert) =>
				eventDateKey(concertDate(concert)) >=
				todayAtVenue(concert.timeZone, now),
		),
	)
}

export function liveLineup(
	groups: readonly DateGroup[],
	journeys: ReadonlyMap<string, JourneyStatus>,
	follows: ReadonlyMap<string, Hype>,
	now: Date = new Date(),
): LiveLineup {
	const year = lineupYear(now)
	const found = new Map<string, { day: string; concert: LineupConcert }>()
	for (const group of groups) {
		for (const concert of [...group.home, ...group.nearby, ...group.away]) {
			const status = journeys.get(concert.id)
			if (!status || !PLANNED.has(status)) continue
			const date = concertDate(concert)
			if (date.year !== year) continue
			const day = eventDateKey(date)
			if (day < todayAtVenue(concert.timeZone, now)) continue
			const top = headliner(concert.performers, follows)
			if (!top) continue
			found.set(concert.id, {
				day,
				concert: {
					artist: top.performer.name,
					hue: artistHue(top.performer.name),
					level: top.hype === 'watch' ? 'home' : top.hype,
					paid: status === 'paid',
					month: date.month,
					day: date.day,
					venue: concert.venueName,
				},
			})
		}
	}
	const ranked = [...found.values()].sort(
		(a, b) =>
			Number(b.concert.paid) - Number(a.concert.paid) ||
			a.day.localeCompare(b.day),
	)
	return {
		year,
		concerts: ranked.slice(0, LINEUP_LIMIT).map((r) => r.concert),
		more: Math.max(0, ranked.length - LINEUP_LIMIT),
	}
}

function concertDate({ date }: Concert): {
	year: number
	month: number
	day: number
} {
	return {
		year: date.getFullYear(),
		month: date.getMonth() + 1,
		day: date.getDate(),
	}
}

/**
 * The concerts offered on the screen where the fan tears tickets: those of the
 * lineup's year still to come, by a followed performer, with no Ticket Journey,
 * and not first-party (those are bought on their own page). The ones matching
 * the fan's hype come first, the soonest first, and each artist has one before
 * any artist has a second.
 */
export function pickCandidates(
	groups: readonly DateGroup[],
	journeys: ReadonlyMap<string, JourneyStatus>,
	follows: ReadonlyMap<string, Hype>,
	now: Date = new Date(),
): PickCandidate[] {
	const year = lineupYear(now)
	const found = new Map<string, { concert: Concert; artist: Performer }>()
	for (const group of groups) {
		for (const concert of [...group.home, ...group.nearby, ...group.away]) {
			if (concert.isFirstParty || journeys.has(concert.id)) continue
			const date = concertDate(concert)
			if (date.year !== year) continue
			if (eventDateKey(date) < todayAtVenue(concert.timeZone, now)) continue
			const top = headliner(concert.performers, follows)
			if (top) found.set(concert.id, { concert, artist: top.performer })
		}
	}
	const taken = new Map<string, number>()
	return [...found.values()]
		.sort(
			(a, b) =>
				Number(b.concert.matched) - Number(a.concert.matched) ||
				a.concert.date.getTime() - b.concert.date.getTime(),
		)
		.map((candidate) => {
			const round = taken.get(candidate.artist.id) ?? 0
			taken.set(candidate.artist.id, round + 1)
			return { candidate, round }
		})
		.sort((a, b) => a.round - b.round)
		.map(({ candidate }) => ({
			concert: candidate.concert,
			artist: candidate.artist.name,
		}))
}

/** A concert offered on a ticket, under the artist it is listed by. */
export interface PickCandidate {
	concert: Concert
	artist: string
}

/** The lineup's concerts the fan's Ticket Journeys already mark, by id. */
export function markedConcerts(
	groups: readonly DateGroup[],
	journeys: ReadonlyMap<string, JourneyStatus>,
	follows: ReadonlyMap<string, Hype>,
	now: Date = new Date(),
): PickCandidate[] {
	const year = lineupYear(now)
	const found = new Map<string, PickCandidate>()
	for (const group of groups) {
		for (const concert of [...group.home, ...group.nearby, ...group.away]) {
			const status = journeys.get(concert.id)
			if (!status || !PLANNED.has(status)) continue
			const date = concertDate(concert)
			if (date.year !== year) continue
			if (eventDateKey(date) < todayAtVenue(concert.timeZone, now)) continue
			const top = headliner(concert.performers, follows)
			if (top) found.set(concert.id, { concert, artist: top.performer.name })
		}
	}
	return [...found.values()].sort(
		(a, b) => a.concert.date.getTime() - b.concert.date.getTime(),
	)
}

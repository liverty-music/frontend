import type { Concert, DateGroup } from '../../../entities/concert'
import {
	eventDateKey,
	todayAtVenue,
} from '../../../lib/time-format/time-format'

/** The most concerts the shared image shows. */
export const SHARED_CONCERT_LIMIT = 6

/**
 * The next concerts the timetable shows, soonest first, at most
 * {@link SHARED_CONCERT_LIMIT}. A concert is upcoming until its date has
 * passed at its Venue: a timetable showing past dates shares none of them.
 */
export function upcomingConcerts(
	groups: readonly DateGroup[],
	now: Date = new Date(),
): Concert[] {
	const upcoming: Concert[] = []
	for (const group of groups) {
		for (const concert of [...group.home, ...group.nearby, ...group.away]) {
			const day = eventDateKey(concertDay(concert))
			if (day < todayAtVenue(concert.timeZone, now)) continue
			upcoming.push(concert)
			if (upcoming.length === SHARED_CONCERT_LIMIT) return upcoming
		}
	}
	return upcoming
}

/** The concert's calendar date at its Venue. */
export function concertDay(concert: Concert): {
	year: number
	month: number
	day: number
} {
	return {
		year: concert.date.getFullYear(),
		month: concert.date.getMonth() + 1,
		day: concert.date.getDate(),
	}
}

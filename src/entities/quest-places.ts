/**
 * Where quest tickets stand on the Timetable (OpenSpec
 * `components/infrastructure/fan/web/global/quest-ticket`, "The first view
 * holds a ticket" and "Further tickets stand apart"). A session keeps places;
 * which Quest takes which is decided by priority each time the Timetable opens.
 */
export type Lane = 'home' | 'near' | 'away'

export const LANES: readonly Lane[] = ['home', 'near', 'away']

/** A lane of one date. The date '' is the row of an empty Timetable. */
export interface Place {
	dateKey: string
	lane: Lane
}

/** A date of the Timetable with the concerts of each lane it shows. */
export interface DateLanes {
	dateKey: string
	concerts: Partial<Record<Lane, number>>
}

/** The fewest dates between two tickets. */
export const PLACE_DISTANCE = 4
export const MAX_TICKETS = 3

interface Spot {
	at: number
	lane: Lane
}

type Random = () => number

function pick<T>(items: readonly T[], random: Random): T | undefined {
	return items[Math.min(items.length - 1, Math.floor(random() * items.length))]
}

function isBlocked(
	blocked: readonly Place[],
	dateKey: string,
	lane: Lane,
): boolean {
	return blocked.some((p) => p.dateKey === dateKey && p.lane === lane)
}

/** The shown lanes of a date that no declined ticket keeps empty. */
function openLanes(date: DateLanes, blocked: readonly Place[]): Lane[] {
	return LANES.filter(
		(lane) =>
			date.concerts[lane] !== undefined &&
			!isBlocked(blocked, date.dateKey, lane),
	)
}

/** Every lane a further ticket can take. */
function emptySpots(
	dates: readonly DateLanes[],
	blocked: readonly Place[],
): Spot[] {
	return dates.flatMap((date, at) =>
		openLanes(date, blocked)
			.filter((lane) => date.concerts[lane] === 0)
			.map((lane) => ({ at, lane })),
	)
}

/**
 * The lanes the first ticket can take: the empty ones of the first date or, when
 * every lane of it holds a concert, those with the fewest.
 */
function firstSpots(
	dates: readonly DateLanes[],
	blocked: readonly Place[],
): Spot[] {
	const first = dates[0]
	if (!first) return []
	const lanes = openLanes(first, blocked)
	const fewest = Math.min(...lanes.map((lane) => first.concerts[lane] ?? 0))
	return lanes
		.filter((lane) => first.concerts[lane] === fewest)
		.map((lane) => ({ at: 0, lane }))
}

function isApart(spot: Spot, taken: readonly Spot[]): boolean {
	return taken.every((t) => Math.abs(t.at - spot.at) >= PLACE_DISTANCE)
}

function placeOf(dates: readonly DateLanes[], spot: Spot): Place {
	return { dateKey: dates[spot.at].dateKey, lane: spot.lane }
}

export interface PlaceRequest {
	dates: readonly DateLanes[]
	/** The places of this session, those with a ticket on them first. */
	held: readonly Place[]
	/** The lanes that stay empty: those of the declined tickets. */
	blocked: readonly Place[]
	random?: Random
}

/**
 * Up to three places, from the top of the Timetable down. The first is on the
 * first date; each further one is in an empty lane, apart from the others. A
 * held place that still fits stays.
 */
export function placeTickets({
	dates,
	held,
	blocked,
	random = Math.random,
}: PlaceRequest): Place[] {
	const first = firstSpots(dates, blocked)
	const empty = emptySpots(dates, blocked)
	const heldSpots = held.flatMap((place) => {
		const at = dates.findIndex((d) => d.dateKey === place.dateKey)
		return (
			(at === 0 ? first : empty).find(
				(s) => s.at === at && s.lane === place.lane,
			) ?? []
		)
	})
	const taken: Spot[] = []
	const head = heldSpots.find((s) => s.at === 0) ?? pick(first, random)
	if (head) taken.push(head)
	for (const spot of heldSpots) {
		if (taken.length < MAX_TICKETS && isApart(spot, taken)) taken.push(spot)
	}
	while (taken.length < MAX_TICKETS) {
		const free = empty.filter((s) => isApart(s, taken))
		const next = pick(
			free.filter((s) => s.at === free[0].at),
			random,
		)
		if (!next) break
		taken.push(next)
	}
	return taken.sort((a, b) => a.at - b.at).map((spot) => placeOf(dates, spot))
}

/**
 * The place of the ticket that replaces a torn one: the empty lane nearest the
 * freed one, other than it, that is apart from every other ticket, or else the
 * freed lane. After the first ticket it stays on the first date.
 */
export function replacementPlace(
	dates: readonly DateLanes[],
	freed: Place,
	others: readonly Place[],
	blocked: readonly Place[],
): Place | undefined {
	const at = (place: Place): number =>
		dates.findIndex((d) => d.dateKey === place.dateKey)
	const from = at(freed)
	const taken: Spot[] = others.map((p) => ({ at: at(p), lane: p.lane }))
	const free = emptySpots(dates, blocked).filter(
		(s) =>
			!(s.at === from && s.lane === freed.lane) &&
			isApart(s, taken) &&
			(from !== 0 || s.at === 0),
	)
	// The closest, the later one first when two are as close.
	const [nearest] = free.sort(
		(a, b) => Math.abs(a.at - from) - Math.abs(b.at - from) || b.at - a.at,
	)
	if (nearest) return placeOf(dates, nearest)
	const again =
		from === 0 ? firstSpots(dates, blocked) : emptySpots(dates, blocked)
	return again.some((s) => s.at === from && s.lane === freed.lane)
		? freed
		: undefined
}

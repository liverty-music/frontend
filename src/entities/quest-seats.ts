import type { QuestKind } from './quest'

/**
 * Where quest tickets sit on the Timetable (OpenSpec
 * `components/infrastructure/fan/web/global/quest-ticket`, "At most one ticket
 * on a screen"): a seat is an empty lane of one date.
 */
export type Lane = 'home' | 'near' | 'away'

export const LANES: readonly Lane[] = ['home', 'near', 'away']

export interface Seat {
	dateKey: string
	lane: Lane
}

/** A date of the Timetable with the lanes that hold no concert. */
export interface DateLanes {
	dateKey: string
	empty: readonly Lane[]
}

/**
 * The fewest dates between two tickets. Rows with one concert are short (about
 * 120 px), so 7 dates are what keeps two tickets off one 412×915 screen.
 */
export const SEAT_DISTANCE = 7
/** How much further than the fewest the next ticket is put at random. */
const SEAT_SPREAD = 2
/** The first ticket sits in one of the first dates. */
const FIRST_DATES = 2
export const MAX_TICKETS = 3

interface Spot {
	at: number
	lane: Lane
}

type Random = () => number

function pick<T>(items: readonly T[], random: Random): T {
	return items[Math.min(items.length - 1, Math.floor(random() * items.length))]
}

function spotsOf(
	dates: readonly DateLanes[],
	blocked: readonly Seat[],
): Spot[] {
	return dates.flatMap((date, at) =>
		date.empty
			.filter(
				(lane) =>
					!blocked.some((s) => s.dateKey === date.dateKey && s.lane === lane),
			)
			.map((lane) => ({ at, lane })),
	)
}

function isApart(spot: Spot, taken: readonly Spot[]): boolean {
	return taken.every((t) => Math.abs(t.at - spot.at) >= SEAT_DISTANCE)
}

/** The spot closest to `at`, the later one first when two are as close. */
function nearest(spots: readonly Spot[], at: number): Spot | undefined {
	return [...spots].sort(
		(a, b) => Math.abs(a.at - at) - Math.abs(b.at - at) || b.at - a.at,
	)[0]
}

/** A new ticket's spot: a stretch after the one before, so they spread out. */
function nextSpot(
	spots: readonly Spot[],
	taken: readonly Spot[],
	random: Random,
): Spot | undefined {
	const free = spots.filter((s) => isApart(s, taken))
	if (free.length === 0) return undefined
	const from =
		taken.length === 0 ? 0 : Math.max(...taken.map((t) => t.at)) + SEAT_DISTANCE
	const to = from + (taken.length === 0 ? FIRST_DATES - 1 : SEAT_SPREAD)
	const stretch = free.filter((s) => s.at >= from && s.at <= to)
	if (stretch.length > 0) return pick(stretch, random)
	// Nothing empty there: the earliest date after it that has an empty lane.
	const later = free.find((s) => s.at > to)
	if (later)
		return pick(
			free.filter((s) => s.at === later.at),
			random,
		)
	return pick(free, random)
}

export interface SeatRequest {
	dates: readonly DateLanes[]
	/** The Quests to show, highest priority first. */
	kinds: readonly QuestKind[]
	/** The seats of this session. */
	held: ReadonlyMap<QuestKind, Seat>
	/** The lanes that stay empty: those of the declined tickets. */
	blocked: readonly Seat[]
	random?: Random
}

/**
 * Seats up to three of `kinds`. A Quest keeps the seat it holds while that lane
 * is empty and apart from the others; otherwise it moves to the nearest lane
 * that is. A Quest that finds none is left out of the result.
 */
export function seatQuests({
	dates,
	kinds,
	held,
	blocked,
	random = Math.random,
}: SeatRequest): Map<QuestKind, Seat> {
	const shown = kinds.slice(0, MAX_TICKETS)
	const spots = spotsOf(dates, blocked)
	const taken: Spot[] = []
	const seats = new Map<QuestKind, Spot>()
	const indexOf = (dateKey: string): number => {
		const i = dates.findIndex((d) => d.dateKey >= dateKey)
		return i === -1 ? dates.length - 1 : i
	}
	const take = (kind: QuestKind, spot: Spot | undefined): void => {
		if (!spot) return
		taken.push(spot)
		seats.set(kind, spot)
	}

	// Held seats first, so a new ticket never pushes one out of its place.
	for (const kind of shown) {
		const seat = held.get(kind)
		if (!seat) continue
		take(
			kind,
			spots.find(
				(s) =>
					dates[s.at].dateKey === seat.dateKey &&
					s.lane === seat.lane &&
					isApart(s, taken),
			),
		)
	}
	for (const kind of shown) {
		if (seats.has(kind)) continue
		const seat = held.get(kind)
		take(
			kind,
			seat
				? nearest(
						spots.filter((s) => isApart(s, taken)),
						indexOf(seat.dateKey),
					)
				: nextSpot(spots, taken, random),
		)
	}

	return new Map(
		shown.flatMap((kind) => {
			const spot = seats.get(kind)
			return spot
				? [[kind, { dateKey: dates[spot.at].dateKey, lane: spot.lane }]]
				: []
		}),
	)
}

/**
 * The seat of the ticket that replaces a torn one: the empty lane nearest the
 * freed one, other than it, that is apart from every other ticket, or else the
 * freed lane.
 */
export function replacementSeat(
	dates: readonly DateLanes[],
	freed: Seat,
	others: readonly Seat[],
	blocked: readonly Seat[],
): Seat | undefined {
	const at = (seat: Seat): number =>
		dates.findIndex((d) => d.dateKey === seat.dateKey)
	const taken: Spot[] = others.map((s) => ({ at: at(s), lane: s.lane }))
	const spots = spotsOf(dates, [...blocked, freed]).filter((s) =>
		isApart(s, taken),
	)
	const found = nearest(spots, at(freed))
	if (found) return { dateKey: dates[found.at].dateKey, lane: found.lane }
	return dates[at(freed)]?.empty.includes(freed.lane) ? freed : undefined
}

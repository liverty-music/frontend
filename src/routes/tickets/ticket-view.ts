import type { Ticket } from '@buf/liverty-music_schema.bufbuild_es/liverty_music/entity/v1/ticket_pb.js'
import { TicketStatus } from '@buf/liverty-music_schema.bufbuild_es/liverty_music/entity/v1/ticket_pb.js'
import { timestampDate } from '@bufbuild/protobuf/wkt'

import { MAX_TICKETS_PER_CODE } from '../../../shared/lib/admission-code/admission-code'
import {
	parseDateKey,
	startOfDay,
	type WallTime,
} from '../../../shared/lib/zoned-time/zoned-time'
import type { ResaleListing } from '../../entities/resale-listing'
import { type CivilDate, todayAtVenue } from '../../lib/time-format/time-format'
import {
	type ConcertPageConcert,
	eventStartInstant,
} from '../concert/concert-page'

/**
 * A ticket's state on the tickets screen:
 * - `not-entered` (未入場): Issued and not yet admitted.
 * - `entered` (入場済み): admitted; `admitTime` says when.
 * - `void` (無効): voided by a refund or resale; never offers a QR code.
 */
export type TicketState = 'not-entered' | 'entered' | 'void'

/** One ticket as the screen shows it (and saves it for offline use). */
export interface TicketView {
	readonly id: string
	readonly eventId: string
	readonly orderId: string
	/** The User holding the ticket; the AdmissionCode's user. */
	readonly userId: string
	readonly resaleWithoutConsentProhibited: boolean
	readonly state: TicketState
	readonly admitTime: Date | null
	/**
	 * The TicketStock the ticket was issued from (its Order's); absent until
	 * read and in older saves.
	 */
	readonly ticketStockId?: string
	/** Its seat type's name, e.g. "S席"; absent until read and in older saves. */
	readonly seatTypeName?: string
}

/** One event and the fan's tickets for it. */
export interface WalletEventGroup {
	readonly eventId: string
	/** The event's details, or null when they could not be read. */
	readonly event: ConcertPageConcert | null
	readonly tickets: readonly TicketView[]
}

/**
 * The eligible person on every ticket's covered-ticket face: the fan's full
 * name and phone number as their User currently records them.
 */
export interface WalletPersonalDetails {
	readonly fullName: string
	/** The phone number in E.164 form. */
	readonly phoneNumber: string
}

/**
 * A ticket's state as the screen shows it, with its official resale listing
 * taken into account:
 * - `listed` (出品中): not yet entered and offered for resale;
 * - `resold` (リセール済み): voided because its listing sold.
 * A listing that expired unsold leaves its ticket `not-entered`.
 */
export type ShownTicketState = TicketState | 'listed' | 'resold'

/** A TicketStock's official resale, as the tickets screen reads it. */
export interface StockResale {
	/** True while resale is open: the stock sold out, admission not open yet. */
	readonly open: boolean
	/** The face value a listing would have: the seat type's price, in yen. */
	readonly price: number
}

/**
 * The ticket's Listed or Sold listing among the fan's listings (newest
 * first), or null. Withdrawn, cancelled and expired listings do not count.
 */
export function listingOf(
	ticket: TicketView,
	listings: readonly ResaleListing[],
): ResaleListing | null {
	return (
		listings.find(
			(l) =>
				l.ticketId === ticket.id &&
				(l.status === 'listed' || l.status === 'sold'),
		) ?? null
	)
}

/** The ticket's state as shown, given the fan's listings. */
export function shownState(
	ticket: TicketView,
	listings: readonly ResaleListing[],
): ShownTicketState {
	const listing = listingOf(ticket, listings)
	if (ticket.state === 'void' && listing?.status === 'sold') return 'resold'
	if (ticket.state === 'not-entered' && listing?.status === 'listed') {
		return 'listed'
	}
	return ticket.state
}

/** The tickets list as last loaded, kept on the device for offline use. */
export interface WalletSnapshot {
	readonly saveTime: Date
	readonly groups: readonly WalletEventGroup[]
	/** The fan's resale listings when the list was saved; absent in older saves. */
	readonly listings?: readonly ResaleListing[]
	/** The fan's personal details when the list was saved; absent in older saves. */
	readonly personalDetails?: WalletPersonalDetails
}

/** Map a proto Ticket to the screen's ticket. */
export function ticketViewFromProto(t: Ticket): TicketView {
	const admitTime = t.admitTime ? timestampDate(t.admitTime) : null
	let state: TicketState
	if (t.status === TicketStatus.VOIDED) state = 'void'
	else if (admitTime) state = 'entered'
	else state = 'not-entered'
	return {
		id: t.id?.value ?? '',
		eventId: t.eventId?.value ?? '',
		orderId: t.orderId?.value ?? '',
		userId: t.userId?.value ?? '',
		resaleWithoutConsentProhibited: t.resaleWithoutConsentProhibited,
		state,
		admitTime,
	}
}

/**
 * When the event begins, for ordering: its start time, else its open time,
 * else the start of its day at the Venue (UTC when the Venue's zone is
 * unknown).
 */
function sortTime(event: ConcertPageConcert): number {
	return (
		(
			eventStartInstant(event) ??
			startOfDay(event.localDate, event.timeZone ?? 'UTC')
		)?.getTime() ?? 0
	)
}

/**
 * A snapshot saved before an Event's times became wall-clock times at its
 * Venue holds instants and no `localDate`: its events keep their date and
 * lose their times, which the live read puts back.
 */
export function restoreSnapshot(saved: WalletSnapshot): WalletSnapshot {
	return {
		...saved,
		groups: saved.groups.map((g) => {
			const e = g.event as Partial<ConcertPageConcert> | null
			if (!g.event || !e || e.localDate) return g
			const localDate = parseDateKey(g.event.dateKey)
			if (!localDate) return { ...g, event: null }
			const wallTime = (t: unknown): WallTime | undefined =>
				typeof (t as WallTime | undefined)?.hour === 'number'
					? (t as WallTime)
					: undefined
			return {
				...g,
				event: {
					...g.event,
					localDate,
					openTime: wallTime(e.openTime),
					startTime: wallTime(e.startTime),
				},
			}
		}),
	}
}

/**
 * How near an event is to the fan holding its tickets:
 * - `attended` (参戦済み): they have entered and hold nothing left to enter;
 * - `today` (ついに当日!!) and `days` (あとN日!), by the Venue's calendar date;
 * - `none`: no label (every ticket void or resold, a past or unknown event).
 */
export type Nearness =
	| { readonly kind: 'attended' | 'today' | 'none' }
	| { readonly kind: 'days'; readonly days: number }

/** Whether today is the event's date at its Venue. */
export function isEventDay(
	event: ConcertPageConcert | null,
	now: Date = new Date(),
): boolean {
	return !!event && event.dateKey === todayAtVenue(event.timeZone, now)
}

/** The nearness of an event, given its tickets' shown states. */
export function nearnessOf(
	event: ConcertPageConcert | null,
	states: readonly ShownTicketState[],
	now: Date = new Date(),
): Nearness {
	const entered = states.includes('entered')
	const waiting = states.some((s) => s === 'not-entered' || s === 'listed')
	if (!entered && !waiting) return { kind: 'none' }
	if (!waiting) return { kind: 'attended' }
	if (!event) return { kind: 'none' }
	const today = parseDateKey(todayAtVenue(event.timeZone, now))
	if (!today) return { kind: 'none' }
	const days = dayNumber(event.localDate) - dayNumber(today)
	if (days < 0) return { kind: 'none' }
	return days === 0 ? { kind: 'today' } : { kind: 'days', days }
}

/** A calendar date as a count of days, for differences between dates. */
function dayNumber(d: CivilDate): number {
	return Date.UTC(d.year, d.month - 1, d.day) / 86_400_000
}

/**
 * Group tickets by event, nearest event first: upcoming events (today
 * included, at the event's Venue) soonest first, then past events most recent first,
 * then events whose details are unknown. Tickets keep their order within an
 * event.
 */
export function groupByEvent(
	tickets: readonly TicketView[],
	events: ReadonlyMap<string, ConcertPageConcert>,
	now: Date = new Date(),
): WalletEventGroup[] {
	const byEvent = new Map<string, TicketView[]>()
	for (const t of tickets) {
		const list = byEvent.get(t.eventId)
		if (list) list.push(t)
		else byEvent.set(t.eventId, [t])
	}
	const groups: WalletEventGroup[] = [...byEvent].map(([eventId, list]) => ({
		eventId,
		event: events.get(eventId) ?? null,
		tickets: list,
	}))
	const rank = (g: WalletEventGroup): number => {
		if (!g.event) return 2
		return g.event.dateKey >= todayAtVenue(g.event.timeZone, now) ? 0 : 1
	}
	return groups.sort((a, b) => {
		const ra = rank(a)
		const rb = rank(b)
		if (ra !== rb) return ra - rb
		if (!a.event || !b.event) return 0
		const diff = sortTime(a.event) - sortTime(b.event)
		return ra === 0 ? diff : -diff
	})
}

/** The tickets of a group that can still enter: Issued, not yet admitted. */
export function enterableTickets(group: WalletEventGroup): TicketView[] {
	return group.tickets.filter((t) => t.state === 'not-entered')
}

/**
 * The tickets the admission code presents: every enterable one, up to 10. The fan
 * and their companions enter together, so none can be left out.
 */
export function presentedTickets(group: WalletEventGroup): TicketView[] {
	return enterableTickets(group).slice(0, MAX_TICKETS_PER_CODE)
}

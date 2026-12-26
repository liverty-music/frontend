import {
	PublishState,
	SeriesType,
	Visibility,
} from '@buf/liverty-music_schema.bufbuild_es/liverty_music/entity/v1/series_pb.js'

import {
	instantToWall,
	parseTimeKey,
	wallToInstant,
} from '../../shared/lib/zoned-time/zoned-time'
import {
	DEFAULT_PER_ACCOUNT_LIMIT,
	MAX_PER_ACCOUNT_LIMIT,
	MIN_PER_ACCOUNT_LIMIT,
} from '../model/concert-model'
import type {
	CalendarDate,
	EventDraftInput,
	SeriesDraftInput,
} from '../services/series-client'
import type { VenueConfirmation } from '../ui/venue-confirm/venue-confirm'
import type { VenuePick } from '../ui/venue-field/venue-field'

/**
 * The editable, transport-agnostic model of a single event row in the editor.
 * Times are 24-hour wall-clock `HH:mm` strings at the event's venue, read in
 * the venue's time zone on the event's local date; empty strings mean "not set". Kept as plain strings so `value.bind`
 * maps directly onto `<input type="date">` and the console time field.
 */
export interface EventFormRow {
	/** The id of the stored Event this row edits; empty for a new date. */
	eventId: string
	/**
	 * The row's publish state. A new row is DRAFT: the server stores a new date
	 * as a DRAFT Event, published later on its own.
	 */
	publishState: PublishState
	/** The place picked from the map catalog; null until one is picked. */
	venue: VenuePick | null
	/**
	 * What the picked place will be, as the member confirmed it: the Venue
	 * that holds it, or the name, area and time zone of a new Venue. Null
	 * until the place is read.
	 */
	place: VenueConfirmation | null
	/** ISO `YYYY-MM-DD` from `<input type="date">`; empty when unset. */
	localDate: string
	/** `HH:mm` from the console time field; empty when unset. */
	startTime: string
	/** `HH:mm` from the console time field; empty when unset. */
	openTime: string
	/**
	 * 1アカウントの上限: the most tickets one account may hold for the date,
	 * as a raw input string. Editable while the date is DRAFT; a published
	 * date's is shown and sent back unchanged.
	 */
	perAccountLimit: string
	/**
	 * The discovered Event the member said this date is; '' for none. Sent as
	 * the date's `discovered_event_id`.
	 */
	discoveredEventId: string
	/** Fans already see the date's concert (`Event.in_catalog`). */
	inCatalog: boolean
	/**
	 * The times the app put in the row (the defaults, or those of the concert
	 * the member answered with), '' for a time it did not put there. The member
	 * entered none of them until the row says something else.
	 */
	suggestedTimes: SuggestedTimes | null
}

/** The editable model of the whole series form. */
export interface ConcertFormModel {
	title: string
	description: string
	type: SeriesType
	visibility: Visibility
	/**
	 * The Series' source page, kept as loaded. The editor offers no control for
	 * it, but sends it back so a save never changes it (it is fixed once the
	 * concert has a PUBLISHED or CANCELLED event).
	 */
	sourceUrl: string
	artistIds: string[]
	events: EventFormRow[]
}

/** Per-field validation errors, keyed for inline display next to each control. */
export interface ConcertFormErrors {
	title?: string
	type?: string
	visibility?: string
	artistIds?: string
	/** Form-level event errors (e.g. the whole list is empty). */
	events?: string
	/** Per-row errors, parallel to `model.events` by index. */
	rows: EventRowErrors[]
}

export interface SuggestedTimes {
	openTime: string
	startTime: string
	/** A concert's times, which hold only for its venue and date. */
	fromConcert: boolean
}

export interface EventRowErrors {
	venueName?: string
	venueArea?: string
	venueTimeZone?: string
	localDate?: string
	/** The start time: after the open time, or skipped by the clocks moving forward. */
	time?: string
	/** The open time does not exist at the venue on that date. */
	openTime?: string
	perAccountLimit?: string
}

/** Returns a blank event row. */
export function emptyEventRow(): EventFormRow {
	return {
		eventId: '',
		publishState: PublishState.DRAFT,
		venue: null,
		place: null,
		localDate: '',
		startTime: '',
		openTime: '',
		perAccountLimit: String(DEFAULT_PER_ACCOUNT_LIMIT),
		discoveredEventId: '',
		inCatalog: false,
		suggestedTimes: null,
	}
}

/** The doors and start times a new concert's first date starts with (design D19). */
export const DEFAULT_OPEN_TIME = '17:00'
export const DEFAULT_START_TIME = '19:00'

/** The first date of a new concert: no venue or date, 開場 17:00, 開演 19:00. */
export function firstEventRow(): EventFormRow {
	return {
		...emptyEventRow(),
		openTime: DEFAULT_OPEN_TIME,
		startTime: DEFAULT_START_TIME,
		suggestedTimes: {
			openTime: DEFAULT_OPEN_TIME,
			startTime: DEFAULT_START_TIME,
			fromConcert: false,
		},
	}
}

/**
 * The date 日程を追加 adds after `previous`: a new DRAFT with the previous
 * date's venue (and the place it was picked as), date, open and start time,
 * so a run of nights at one venue needs only the date changed (design D19).
 * Its per-account limit starts at the default, as every new date's does.
 * A venue that was never matched to a map place (an older published date) is
 * not copied: a new date's venue is always a picked place.
 */
export function nextEventRow(previous: EventFormRow | undefined): EventFormRow {
	if (!previous) return firstEventRow()
	return {
		...emptyEventRow(),
		venue: previous.venue?.placeId ? { ...previous.venue } : null,
		place: previous.venue?.placeId ? previous.place : null,
		localDate: previous.localDate,
		openTime: previous.openTime,
		startTime: previous.startTime,
		// A time the app put there stays the app's when a date copies it.
		suggestedTimes: previous.suggestedTimes,
	}
}

/** The times of a row that the member did not enter, emptied. */
export function dropSuggestedTimes(row: EventFormRow): void {
	const suggested = row.suggestedTimes
	if (!suggested) return
	if (row.openTime === suggested.openTime) row.openTime = ''
	if (row.startTime === suggested.startTime) row.startTime = ''
	row.suggestedTimes = null
}

/** Fills the empty times of a row from those given, in place of earlier ones. */
export function suggestTimes(
	row: EventFormRow,
	times: Pick<SuggestedTimes, 'openTime' | 'startTime'>,
): void {
	dropSuggestedTimes(row)
	const openTime = row.openTime ? '' : times.openTime
	const startTime = row.startTime ? '' : times.startTime
	row.openTime ||= openTime
	row.startTime ||= startTime
	row.suggestedTimes = { openTime, startTime, fromConcert: true }
}

/** Returns a blank form model (a SINGLE, PUBLIC draft with its first date). */
export function emptyFormModel(): ConcertFormModel {
	return {
		title: '',
		description: '',
		type: SeriesType.SINGLE,
		visibility: Visibility.PUBLIC,
		sourceUrl: '',
		artistIds: [],
		events: [firstEventRow()],
	}
}

/** Parses an ISO `YYYY-MM-DD` string into a calendar triple, or null. */
export function parseIsoDate(iso: string): CalendarDate | null {
	const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim())
	if (!m) return null
	const year = Number(m[1])
	const month = Number(m[2])
	const day = Number(m[3])
	if (month < 1 || month > 12 || day < 1 || day > 31) return null
	return { year, month, day }
}

/** The time of day of an `HH:mm` entry, or null when empty or malformed. */
export function parseWallTime(
	hhmm: string,
): { hour: number; minute: number } | null {
	return parseTimeKey(hhmm.trim()) ?? null
}

/**
 * The time zone a row's times are read in: its venue's, from the place the
 * member picked and confirmed (a stored Venue's zone, or the zone chosen for a
 * new one). '' while no place is read or the venue has no zone.
 */
export function rowTimeZone(row: EventFormRow): string {
	return row.place?.timeZone ?? ''
}

/**
 * True when `hhmm` on `date` does not exist at the venue because the clocks
 * move forward then. A time that is empty or malformed, or a row with no zone
 * yet, is not skipped.
 */
export function isSkippedTime(
	date: CalendarDate,
	hhmm: string,
	zone: string,
): boolean {
	const time = parseWallTime(hhmm)
	if (!time || !zone) return false
	return wallToInstant({ ...date, ...time }, zone) === undefined
}

/** Compares a calendar date against a "today" triple. Negative when before. */
function compareToToday(date: CalendarDate, today: CalendarDate): number {
	if (date.year !== today.year) return date.year - today.year
	if (date.month !== today.month) return date.month - today.month
	return date.day - today.day
}

/**
 * The current calendar date in `zone`; in UTC−12 (the last zone to reach a
 * date) when the zone is not known, so a date is never called past too early.
 */
export function todayCalendarDate(
	zone: string | undefined,
	now: Date = new Date(),
): CalendarDate {
	const w = instantToWall(now, zone || 'Etc/GMT+12')
	return { year: w.year, month: w.month, day: w.day }
}

/**
 * Validates the form model, mirroring the backend boundary rules so a member
 * sees inline errors before a round-trip: title required; a valid series type
 * and visibility (the UNSPECIFIED zero value is rejected); at least one
 * performer; at least one event; each event needs a venue name and a valid,
 * non-past local date; open time must not be after start time; and a new or
 * DRAFT date's per-account limit is a whole number from 1 to 10.
 *
 * The current date is read at each row's venue (UTC−12 while its zone is
 * unknown); `today` replaces it for every row, and `now` sets the moment it is
 * read at, so the past-date rule is deterministic and unit-testable. The past-date rule applies only to
 * new and DRAFT rows: a PUBLISHED or CANCELLED event legitimately carries a
 * past date while its concert is corrected. `allowPastDates` relaxes it for
 * every row.
 */
export function validateConcertForm(
	model: ConcertFormModel,
	options?: { today?: CalendarDate; now?: Date; allowPastDates?: boolean },
): ConcertFormErrors {
	const allowPastDates = options?.allowPastDates ?? false
	const errors: ConcertFormErrors = { rows: [] }

	if (model.title.trim() === '') {
		errors.title = 'concertEditor.error.title'
	}
	if (model.type === SeriesType.UNSPECIFIED) {
		errors.type = 'concertEditor.error.type'
	}
	if (model.visibility === Visibility.UNSPECIFIED) {
		errors.visibility = 'concertEditor.error.visibility'
	}
	if (model.artistIds.length === 0) {
		errors.artistIds = 'concertEditor.error.performers'
	}
	if (model.events.length === 0) {
		errors.events = 'concertEditor.error.events'
	}

	for (const row of model.events) {
		const rowErrors: EventRowErrors = {}
		// A venue is a place picked from the map catalog, never a typed name.
		// A published or cancelled date keeps its venue, which is not sent.
		if (!venueAndDateFixed(row)) Object.assign(rowErrors, venueErrors(row))
		const date = parseIsoDate(row.localDate)
		if (date === null) {
			rowErrors.localDate = 'concertEditor.error.date'
		} else if (
			!allowPastDates &&
			!venueAndDateFixed(row) &&
			compareToToday(
				date,
				options?.today ?? todayCalendarDate(rowTimeZone(row), options?.now),
			) < 0
		) {
			rowErrors.localDate = 'concertEditor.error.pastDate'
		} else {
			const zone = rowTimeZone(row)
			const start = parseWallTime(row.startTime)
			const open = parseWallTime(row.openTime)
			if (isSkippedTime(date, row.startTime, zone)) {
				rowErrors.time = 'concertEditor.error.timeSkipped'
			} else if (isSkippedTime(date, row.openTime, zone)) {
				rowErrors.openTime = 'concertEditor.error.timeSkipped'
			} else if (
				start &&
				open &&
				open.hour * 60 + open.minute > start.hour * 60 + start.minute
			) {
				rowErrors.time = 'concertEditor.error.openAfterStart'
			}
		}
		if (!hasFixedVenueAndDate(row) && !isPerAccountLimit(row.perAccountLimit)) {
			rowErrors.perAccountLimit = 'concertEditor.error.perAccountLimit'
		}
		errors.rows.push(rowErrors)
	}

	return errors
}

/**
 * A new or DRAFT date needs a picked place that has been read; a new Venue
 * also needs the name, area and time zone the member confirmed.
 */
function venueErrors(row: EventFormRow): EventRowErrors {
	if (!row.venue?.placeId) {
		return { venueName: 'concertEditor.error.venueNotPicked' }
	}
	const place = row.place
	if (!place || place.placeId !== row.venue.placeId) {
		return { venueName: 'concertEditor.error.venueNotConfirmed' }
	}
	if (place.kind === 'venue') return {}
	const errors: EventRowErrors = {}
	if (place.name === '') errors.venueName = 'concertEditor.error.venueName'
	if (place.adminArea === '') errors.venueArea = 'concertEditor.error.venueArea'
	if (place.timeZone === '')
		errors.venueTimeZone = 'concertEditor.error.venueTimeZone'
	return errors
}

/** True for a whole number of tickets one admission code can present (1 to 10). */
export function isPerAccountLimit(value: string): boolean {
	const trimmed = value.trim()
	if (!/^\d+$/.test(trimmed)) return false
	const n = Number(trimmed)
	return n >= MIN_PER_ACCOUNT_LIMIT && n <= MAX_PER_ACCOUNT_LIMIT
}

/** True when the row's venue and date are fixed (a PUBLISHED or CANCELLED event). */
export function hasFixedVenueAndDate(row: EventFormRow): boolean {
	return (
		row.publishState === PublishState.PUBLISHED ||
		row.publishState === PublishState.CANCELLED
	)
}

/**
 * True when the row's venue and date cannot change: fans already see its
 * concert, as a PUBLISHED or CANCELLED date or a draft of a discovered one.
 */
export function venueAndDateFixed(row: EventFormRow): boolean {
	return row.inCatalog || hasFixedVenueAndDate(row)
}

/** True when the validation result has no field- or row-level errors. */
export function isFormValid(errors: ConcertFormErrors): boolean {
	if (
		errors.title ||
		errors.type ||
		errors.visibility ||
		errors.artistIds ||
		errors.events
	) {
		return false
	}
	return errors.rows.every(
		(r) =>
			!r.venueName &&
			!r.venueArea &&
			!r.venueTimeZone &&
			!r.localDate &&
			!r.time &&
			!r.openTime &&
			!r.perAccountLimit,
	)
}

/**
 * Converts a validated form model into the transport-agnostic
 * {@link SeriesDraftInput} the RPC client marshals. Assumes the model already
 * passed {@link validateConcertForm}; malformed dates fall back to a zero
 * triple, which the caller prevents by gating on validity first.
 */
export function toSeriesDraftInput(model: ConcertFormModel): SeriesDraftInput {
	const events: EventDraftInput[] = model.events.map((row) => {
		const date = parseIsoDate(row.localDate) ?? { year: 0, month: 0, day: 0 }
		const start = parseWallTime(row.startTime)
		const open = parseWallTime(row.openTime)
		return {
			...(row.eventId ? { eventId: row.eventId } : {}),
			// A fixed (published or cancelled) date resends the listed name it
			// was loaded with, which Update compares to keep its venue; a new
			// or draft date sends the name the member confirmed.
			venueName: venueAndDateFixed(row)
				? (row.venue?.name ?? '')
				: row.place?.name || row.venue?.name || '',
			...(row.venue?.placeId ? { placeId: row.venue.placeId } : {}),
			// A new Venue is created from what the member confirmed; the
			// server ignores both for a place a Venue already holds.
			...(row.place?.kind === 'draft' && !venueAndDateFixed(row)
				? { adminArea: row.place.adminArea, timeZone: row.place.timeZone }
				: {}),
			localDate: date,
			...(row.discoveredEventId
				? { discoveredEventId: row.discoveredEventId }
				: {}),
			...(start ? { startTime: start } : {}),
			...(open ? { openTime: open } : {}),
			// A published date's limit is sent back as loaded, so Update keeps it.
			...(isPerAccountLimit(row.perAccountLimit)
				? { perAccountLimit: Number(row.perAccountLimit.trim()) }
				: {}),
		}
	})
	return {
		title: model.title.trim(),
		type: model.type,
		visibility: model.visibility,
		...(model.description.trim()
			? { description: model.description.trim() }
			: {}),
		...(model.sourceUrl ? { sourceUrl: model.sourceUrl } : {}),
		artistIds: [...model.artistIds],
		events,
	}
}

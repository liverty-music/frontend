import {
	PublishState,
	SeriesType,
	Visibility,
} from '@buf/liverty-music_schema.bufbuild_es/liverty_music/entity/v1/series_pb.js'
import { describe, expect, it } from 'vitest'

import {
	type ConcertFormModel,
	emptyFormModel,
	isFormValid,
	isSkippedTime,
	nextEventRow,
	parseIsoDate,
	parseWallTime,
	rowTimeZone,
	toSeriesDraftInput,
	validateConcertForm,
} from '../../../organizer/concert-editor/concert-form'

const TODAY = { year: 2026, month: 6, day: 15 }

/** A fully valid model anchored a day after TODAY. */
function validModel(): ConcertFormModel {
	return {
		title: 'Summer Tour',
		description: 'A tour',
		type: SeriesType.TOUR,
		visibility: Visibility.PUBLIC,
		sourceUrl: '',
		artistIds: ['a1'],
		events: [
			{
				eventId: '',
				publishState: PublishState.DRAFT,
				venue: {
					placeId: 'ChIJ-zepp-tokyo',
					name: 'Zepp Tokyo',
					address: '東京都江東区青海1-3-11',
				},
				place: {
					placeId: 'ChIJ-zepp-tokyo',
					kind: 'venue',
					name: 'Zepp Tokyo',
					countryCode: 'JP',
					adminArea: 'JP-13',
					timeZone: 'Asia/Tokyo',
				},
				localDate: '2026-06-16',
				startTime: '19:00',
				openTime: '18:00',
				perAccountLimit: '4',
				discoveredEventId: '',
				inCatalog: false,
				suggestedTimes: null,
			},
		],
	}
}

const LIMIT_SPEC =
	'components/infrastructure/organizer/web/route/concert-editor'

describe('a new concert and an added date (design D19)', () => {
	it('starts the first date of a new concert with doors 17:00 and start 19:00', () => {
		// @spec components/infrastructure/organizer/web/route/concert-editor "Defaults of a new concert"
		const [first] = emptyFormModel().events
		expect(first.openTime).toBe('17:00')
		expect(first.startTime).toBe('19:00')
		expect(first.publishState).toBe(PublishState.DRAFT)
		expect(first.venue).toBeNull()
		expect(first.localDate).toBe('')
	})

	it('copies the previous date into a new draft date', () => {
		// @spec components/infrastructure/organizer/web/route/concert-editor "Another night at the same venue"
		const previous = {
			eventId: 'e-1103',
			publishState: PublishState.PUBLISHED,
			venue: {
				placeId: 'ChIJ-haneda',
				name: 'Zepp Haneda (TOKYO)',
				address: '大田区羽田空港',
			},
			place: {
				placeId: 'ChIJ-haneda',
				kind: 'venue' as const,
				name: 'Zepp Haneda (TOKYO)',
				countryCode: 'JP',
				adminArea: 'JP-13',
				timeZone: 'Asia/Tokyo',
			},
			localDate: '2026-11-03',
			openTime: '17:00',
			startTime: '18:00',
			perAccountLimit: '6',
			discoveredEventId: '',
			inCatalog: true,
			suggestedTimes: null,
		}
		const next = nextEventRow(previous)
		expect(next).toEqual({
			eventId: '',
			discoveredEventId: '',
			inCatalog: false,
			suggestedTimes: null,
			publishState: PublishState.DRAFT,
			venue: previous.venue,
			place: previous.place,
			localDate: '2026-11-03',
			openTime: '17:00',
			startTime: '18:00',
			// A new date starts at the default limit, not the previous date's.
			perAccountLimit: '4',
		})
		// The new date has its own venue, so a new pick changes only it.
		expect(next.venue).not.toBe(previous.venue)
	})

	it('does not copy a venue that was never matched to a map place', () => {
		const next = nextEventRow({
			eventId: 'e-old',
			publishState: PublishState.PUBLISHED,
			venue: { placeId: '', name: '渋谷のライブハウス', address: '' },
			place: null,
			localDate: '2026-11-03',
			openTime: '',
			startTime: '18:00',
			perAccountLimit: '4',
			discoveredEventId: '',
			inCatalog: false,
			suggestedTimes: null,
		})
		expect(next.venue).toBeNull()
		expect(next.localDate).toBe('2026-11-03')
		expect(next.startTime).toBe('18:00')
	})
})

describe('parseIsoDate', () => {
	it('parses a valid ISO date into a calendar triple', () => {
		expect(parseIsoDate('2026-06-16')).toEqual({
			year: 2026,
			month: 6,
			day: 16,
		})
	})

	it('rejects malformed input', () => {
		expect(parseIsoDate('2026/06/16')).toBeNull()
		expect(parseIsoDate('')).toBeNull()
		expect(parseIsoDate('2026-13-01')).toBeNull()
	})
})

describe('times at the venue', () => {
	it('reads an HH:mm entry as a time of day', () => {
		expect(parseWallTime('19:30')).toEqual({ hour: 19, minute: 30 })
	})

	it('returns null for empty or malformed times', () => {
		expect(parseWallTime('')).toBeNull()
		expect(parseWallTime('25:00')).toBeNull()
		expect(parseWallTime('7pm')).toBeNull()
	})

	it('reads the zone of a row from its confirmed place', () => {
		expect(rowTimeZone(validModel().events[0])).toBe('Asia/Tokyo')
	})

	it('finds a time the clocks skip, and only in a zone that skips it', () => {
		const day = { year: 2027, month: 3, day: 14 }
		expect(isSkippedTime(day, '02:30', 'America/New_York')).toBe(true)
		expect(isSkippedTime(day, '03:30', 'America/New_York')).toBe(false)
		expect(isSkippedTime(day, '02:30', 'Asia/Tokyo')).toBe(false)
		// No zone yet: nothing is skipped.
		expect(isSkippedTime(day, '02:30', '')).toBe(false)
	})
})

describe('validateConcertForm', () => {
	it('passes a fully valid model', () => {
		const errors = validateConcertForm(validModel(), { today: TODAY })
		expect(isFormValid(errors)).toBe(true)
	})

	it('requires a title', () => {
		const model = { ...validModel(), title: '   ' }
		const errors = validateConcertForm(model, { today: TODAY })
		expect(errors.title).toBeDefined()
		expect(isFormValid(errors)).toBe(false)
	})

	it('rejects the UNSPECIFIED series type and visibility', () => {
		const model = {
			...validModel(),
			type: SeriesType.UNSPECIFIED,
			visibility: Visibility.UNSPECIFIED,
		}
		const errors = validateConcertForm(model, { today: TODAY })
		expect(errors.type).toBeDefined()
		expect(errors.visibility).toBeDefined()
	})

	it('requires at least one performer', () => {
		const model = { ...validModel(), artistIds: [] }
		const errors = validateConcertForm(model, { today: TODAY })
		expect(errors.artistIds).toBeDefined()
	})

	it('needs no picked place for a published date, which keeps its venue', () => {
		const model = validModel()
		model.events[0].publishState = PublishState.PUBLISHED
		model.events[0].venue = { placeId: '', name: 'Zepp Tokyo', address: '' }
		const errors = validateConcertForm(model, { today: TODAY })
		expect(errors.rows[0].venueName).toBeUndefined()
		expect(toSeriesDraftInput(model).events[0].placeId).toBeUndefined()
	})

	it('requires a venue picked from the map catalog per event', () => {
		const model = validModel()
		model.events[0].venue = null
		const errors = validateConcertForm(model, { today: TODAY })
		expect(errors.rows[0].venueName).toBe('concertEditor.error.venueNotPicked')
	})

	it('requires a valid date per event', () => {
		const model = validModel()
		model.events[0].localDate = ''
		const errors = validateConcertForm(model, { today: TODAY })
		expect(errors.rows[0].localDate).toBeDefined()
	})

	it('rejects a past date by default', () => {
		const model = validModel()
		model.events[0].localDate = '2026-06-14'
		const errors = validateConcertForm(model, { today: TODAY })
		expect(errors.rows[0].localDate).toContain('past')
	})

	it('allows a past date when editing a published series', () => {
		const model = validModel()
		model.events[0].localDate = '2026-06-14'
		const errors = validateConcertForm(model, {
			today: TODAY,
			allowPastDates: true,
		})
		expect(errors.rows[0].localDate).toBeUndefined()
	})

	it('allows the past date of a published or cancelled event, not of a draft', () => {
		const model = validModel()
		model.events = [
			{
				...model.events[0],
				eventId: 'e1',
				publishState: PublishState.PUBLISHED,
				localDate: '2026-06-14',
			},
			{
				...model.events[0],
				eventId: 'e2',
				publishState: PublishState.CANCELLED,
				localDate: '2026-06-14',
			},
			{ ...model.events[0], localDate: '2026-06-14' },
		]
		const errors = validateConcertForm(model, { today: TODAY })
		expect(errors.rows[0].localDate).toBeUndefined()
		expect(errors.rows[1].localDate).toBeUndefined()
		expect(errors.rows[2].localDate).toContain('past')
	})

	it('rejects an open time later than the start time', () => {
		const model = validModel()
		model.events[0].openTime = '20:00'
		model.events[0].startTime = '19:00'
		const errors = validateConcertForm(model, { today: TODAY })
		expect(errors.rows[0].time).toBeDefined()
	})

	it('accepts an open time equal to the start time', () => {
		const model = validModel()
		model.events[0].openTime = '19:00'
		model.events[0].startTime = '19:00'
		const errors = validateConcertForm(model, { today: TODAY })
		expect(errors.rows[0].time).toBeUndefined()
	})

	it('@spec components/infrastructure/organizer/web/route/concert-editor "Time skipped by the clocks moving forward"', () => {
		const model = validModel()
		model.events[0].place = {
			placeId: 'ChIJ-zepp-tokyo',
			kind: 'draft',
			name: 'Radio City',
			countryCode: 'US',
			adminArea: 'US-NY',
			timeZone: 'America/New_York',
		}
		model.events[0].localDate = '2027-03-14'
		model.events[0].openTime = '01:30'
		model.events[0].startTime = '02:30'
		const errors = validateConcertForm(model, {
			today: { year: 2027, month: 3, day: 1 },
		})
		expect(errors.rows[0].time).toBe('concertEditor.error.timeSkipped')
		expect(isFormValid(errors)).toBe(false)
		// A skipped open time is flagged on the open time field.
		model.events[0].openTime = '02:15'
		model.events[0].startTime = '03:30'
		expect(
			validateConcertForm(model, { today: { year: 2027, month: 3, day: 1 } })
				.rows[0].openTime,
		).toBe('concertEditor.error.timeSkipped')
	})

	it('reads the current date at the venue when no date is injected', () => {
		const model = validModel()
		model.events[0].localDate = '2026-06-15'
		// 23:59 on 15 June in Tokyo: the date is today there.
		expect(
			validateConcertForm(model, { now: new Date('2026-06-15T14:59:00Z') })
				.rows[0].localDate,
		).toBeUndefined()
		// A minute later it is 16 June in Tokyo, but still 15 June in London.
		const after = new Date('2026-06-15T15:00:00Z')
		expect(
			validateConcertForm(model, { now: after }).rows[0].localDate,
		).toContain('past')
		model.events[0].place = {
			placeId: 'ChIJ-zepp-tokyo',
			kind: 'venue',
			name: 'O2 Arena',
			countryCode: 'GB',
			adminArea: 'GB-ENG',
			timeZone: 'Europe/London',
		}
		expect(
			validateConcertForm(model, { now: after }).rows[0].localDate,
		).toBeUndefined()
	})

	it('flags an empty event list', () => {
		const model = {
			...emptyFormModel(),
			title: 'x',
			artistIds: ['a1'],
			events: [],
		}
		const errors = validateConcertForm(model, { today: TODAY })
		expect(errors.events).toBeDefined()
	})
})

describe('toSeriesDraftInput', () => {
	it('maps the model into the transport input, trimming and omitting empties', () => {
		const model = validModel()
		model.title = '  Summer Tour  '
		const input = toSeriesDraftInput(model)

		expect(input.title).toBe('Summer Tour')
		expect(input.type).toBe(SeriesType.TOUR)
		expect(input.visibility).toBe(Visibility.PUBLIC)
		expect(input.artistIds).toEqual(['a1'])
		expect(input.events).toHaveLength(1)
		expect(input.events[0].venueName).toBe('Zepp Tokyo')
		// The picked place goes with the venue name: never a typed name alone.
		expect(input.events[0].placeId).toBe('ChIJ-zepp-tokyo')
		expect(input.events[0].localDate).toEqual({ year: 2026, month: 6, day: 16 })
		// Times are wall clocks at the venue, not instants.
		expect(input.events[0].startTime).toEqual({ hour: 19, minute: 0 })
		expect(input.events[0].openTime).toEqual({ hour: 18, minute: 0 })
	})

	it('sends the id of a stored event and none for a new date', () => {
		const model = validModel()
		model.events = [
			{
				...model.events[0],
				eventId: 'e1',
				publishState: PublishState.PUBLISHED,
			},
			{ ...model.events[0] },
		]
		const input = toSeriesDraftInput(model)
		expect(input.events[0].eventId).toBe('e1')
		expect(input.events[1].eventId).toBeUndefined()
	})

	it('sends the loaded source page back unchanged', () => {
		const model = validModel()
		model.sourceUrl = 'https://example.com/tour'
		expect(toSeriesDraftInput(model).sourceUrl).toBe('https://example.com/tour')
		expect(toSeriesDraftInput(validModel()).sourceUrl).toBeUndefined()
	})

	it('omits start/open when unset', () => {
		const model = validModel()
		model.events[0].startTime = ''
		model.events[0].openTime = ''
		const input = toSeriesDraftInput(model)
		expect(input.events[0].startTime).toBeUndefined()
		expect(input.events[0].openTime).toBeUndefined()
	})
})

describe("each date's per-account limit", () => {
	it(`@spec ${LIMIT_SPEC} "New date"`, () => {
		expect(emptyFormModel().events[0].perAccountLimit).toBe('4')
		expect(nextEventRow(undefined).perAccountLimit).toBe('4')
	})

	it(`@spec ${LIMIT_SPEC} "Group tickets"`, () => {
		const model = validModel()
		model.events[0].perAccountLimit = '6'
		const errors = validateConcertForm(model, { today: TODAY })
		expect(isFormValid(errors)).toBe(true)
		expect(toSeriesDraftInput(model).events[0].perAccountLimit).toBe(6)
	})

	it(`@spec ${LIMIT_SPEC} "Above one admission code"`, () => {
		for (const value of ['11', '0', '', '2.5']) {
			const model = validModel()
			model.events[0].perAccountLimit = value
			const errors = validateConcertForm(model, { today: TODAY })
			expect(errors.rows[0].perAccountLimit).toBe(
				'concertEditor.error.perAccountLimit',
			)
			expect(isFormValid(errors)).toBe(false)
		}
		const model = validModel()
		model.events[0].perAccountLimit = '10'
		expect(
			validateConcertForm(model, { today: TODAY }).rows[0].perAccountLimit,
		).toBeUndefined()
	})

	it(`@spec ${LIMIT_SPEC} "Published date"`, () => {
		// A published date's limit is not checked and goes back as loaded,
		// so Update keeps it.
		const model = validModel()
		model.events[0] = {
			...model.events[0],
			eventId: 'e1',
			publishState: PublishState.PUBLISHED,
			perAccountLimit: '6',
		}
		const errors = validateConcertForm(model, { today: TODAY })
		expect(errors.rows[0].perAccountLimit).toBeUndefined()
		expect(toSeriesDraftInput(model).events[0].perAccountLimit).toBe(6)
	})
})

describe('the venue of a new or draft date', () => {
	const NEW_PLACE = {
		placeId: 'ChIJ-zepp-tokyo',
		kind: 'draft' as const,
		name: 'Zepp Haneda',
		countryCode: 'JP',
		adminArea: 'JP-14',
		timeZone: 'Asia/Tokyo',
	}

	function withPlace(place: Partial<typeof NEW_PLACE> | null) {
		const model = validModel()
		model.events[0].place = place ? { ...NEW_PLACE, ...place } : null
		return model
	}

	it('sends the name, area and time zone the member confirmed for a new Venue', () => {
		// @spec components/infrastructure/organizer/web/route/concert-editor "Member renames the venue and changes the area"
		const input = toSeriesDraftInput(withPlace({}))
		expect(input.events[0]).toMatchObject({
			placeId: 'ChIJ-zepp-tokyo',
			venueName: 'Zepp Haneda',
			adminArea: 'JP-14',
			timeZone: 'Asia/Tokyo',
		})
	})

	it('sends no area or time zone for a place a Venue already holds', () => {
		const input = toSeriesDraftInput(validModel())
		expect(input.events[0].adminArea).toBeUndefined()
		expect(input.events[0].timeZone).toBeUndefined()
		expect(input.events[0].venueName).toBe('Zepp Tokyo')
	})

	it('does not save a new Venue without a name, an area or a time zone', () => {
		// @spec components/infrastructure/organizer/web/route/concert-editor "No suggested area"
		// @spec components/infrastructure/organizer/web/route/concert-editor "Several zones and none suggested"
		const errors = validateConcertForm(
			withPlace({ name: '', adminArea: '', timeZone: '' }),
			{
				today: { year: 2026, month: 1, day: 1 },
			},
		)
		expect(errors.rows[0]).toMatchObject({
			venueName: 'concertEditor.error.venueName',
			venueArea: 'concertEditor.error.venueArea',
			venueTimeZone: 'concertEditor.error.venueTimeZone',
		})
		expect(isFormValid(errors)).toBe(false)
	})

	it('does not save a picked place that has not been read', () => {
		// @spec components/infrastructure/organizer/web/route/concert-editor "Place cannot be read"
		const errors = validateConcertForm(withPlace(null), {
			today: { year: 2026, month: 1, day: 1 },
		})
		expect(errors.rows[0].venueName).toBe(
			'concertEditor.error.venueNotConfirmed',
		)
	})

	it("resends the listed name of a published date, not its Venue's name", () => {
		const model = validModel()
		model.events[0].publishState = PublishState.PUBLISHED
		model.events[0].venue = {
			placeId: 'ChIJ-zepp-tokyo',
			name: 'Zepp Haneda',
			address: '',
		}
		model.events[0].place = {
			...NEW_PLACE,
			kind: 'venue',
			name: 'Zepp Haneda (TOKYO)',
		}
		const input = toSeriesDraftInput(model)
		expect(input.events[0].venueName).toBe('Zepp Haneda')
		expect(input.events[0].adminArea).toBeUndefined()
	})
})

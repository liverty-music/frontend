import { describe, expect, it } from 'vitest'

import {
	type ConcertPageConcert,
	googleCalendarUrl,
	performerNames,
} from './concert-page'

const event = (o: Partial<ConcertPageConcert> = {}): ConcertPageConcert => ({
	id: 'event-1',
	seriesId: 'series-1',
	title: 'Autumn Tour 2026',
	description: '',
	coverUrl: '',
	performers: [
		{ id: 'a-1', name: 'The Band', mbid: '' },
		{ id: 'a-2', name: 'Guest', mbid: '' },
	],
	dateKey: '2027-02-20',
	date: new Date(2027, 1, 20),
	localDate: { year: 2027, month: 2, day: 20 },
	openTime: { hour: 18, minute: 30 },
	startTime: { hour: 19, minute: 30 },
	timeZone: 'Europe/London',
	venueName: 'The O2',
	adminArea: '',
	cancelled: false,
	...o,
})

describe('googleCalendarUrl', () => {
	it("adds the event for two hours from its start, at the venue's wall clock and zone", () => {
		const url = new URL(googleCalendarUrl(event()))

		expect(url.origin + url.pathname).toBe(
			'https://calendar.google.com/calendar/render',
		)
		expect(url.searchParams.get('action')).toBe('TEMPLATE')
		expect(url.searchParams.get('text')).toBe('Autumn Tour 2026')
		expect(url.searchParams.get('dates')).toBe(
			'20270220T193000/20270220T213000',
		)
		expect(url.searchParams.get('ctz')).toBe('Europe/London')
		expect(url.searchParams.get('location')).toBe('The O2')
	})

	it('ends on the next date when the show runs past midnight', () => {
		const url = new URL(
			googleCalendarUrl(event({ startTime: { hour: 23, minute: 0 } })),
		)

		expect(url.searchParams.get('dates')).toBe(
			'20270220T230000/20270221T010000',
		)
	})

	it('starts at 19:00 without a start time, and names no zone when it is unknown', () => {
		const url = new URL(
			googleCalendarUrl(event({ startTime: undefined, timeZone: undefined })),
		)

		expect(url.searchParams.get('dates')).toBe(
			'20270220T190000/20270220T210000',
		)
		expect(url.searchParams.has('ctz')).toBe(false)
	})
})

describe('performerNames', () => {
	it('joins the performers as the virtual ticket prints them', () => {
		expect(performerNames(event())).toBe('The Band / Guest')
		expect(performerNames(event({ performers: [] }))).toBe('')
	})
})

import { describe, expect, it } from 'vitest'

import { useViewerZone } from '../../../test/helpers/viewer-zone'
import type { ArtistFanart } from '../../entities/artist'
import type { Concert } from '../../entities/concert'
import {
	eventCalendarUrl,
	eventHeroSources,
	eventZoneText,
} from './concert-sheet-utils'

const concert = (o: Partial<Concert> = {}): Concert =>
	({
		id: 'event-1',
		title: 'LIVE',
		venueName: 'The O2',
		date: new Date(2027, 1, 20),
		openTime: '18:30',
		startTime: '19:30',
		timeZone: 'Europe/London',
		...o,
	}) as Concert

useViewerZone('Asia/Tokyo')

describe('the concert sheet’s calendar link and zone', () => {
	it("adds the event at its time in the venue's zone", () => {
		const url = new URL(eventCalendarUrl(concert()))

		expect(url.searchParams.get('dates')).toBe(
			'20270220T193000/20270220T213000',
		)
		expect(url.searchParams.get('ctz')).toBe('Europe/London')
	})

	it('ends on the next date when the show runs past midnight', () => {
		const url = new URL(eventCalendarUrl(concert({ startTime: '23:00' })))

		expect(url.searchParams.get('dates')).toBe(
			'20270220T230000/20270221T010000',
		)
	})

	it("names the venue's zone and gives the fan's times for a show abroad", () => {
		expect(eventZoneText(concert(), 'ja')).toBe(
			'ロンドン時間（日本時間 2月21日(日) 03:30 / 04:30）',
		)
	})

	it('shows no zone for a show in Japan', () => {
		expect(eventZoneText(concert({ timeZone: 'Asia/Tokyo' }), 'ja')).toBe('')
	})
})

describe('the concert sheet’s hero sources', () => {
	/** A concert whose artist has the given fanart. */
	const withFanart = (fanart: ArtistFanart): Concert =>
		concert({ artist: { id: 'a', name: 'A', mbid: '', fanart } })

	const hero = [
		{ url: 'https://cdn.example/a/640.webp', width: 640 },
		{ url: 'https://cdn.example/a/960.webp', width: 960 },
		{ url: 'https://cdn.example/a/1280.webp', width: 1280 },
		{ url: 'https://cdn.example/a/1920.webp', width: 1920 },
	]

	// @spec components/infrastructure/fan/web/global/concert-sheet "Artist has a hero"
	it('offers every width of the hero, with the narrowest as src', () => {
		const event = withFanart({ artistHero: hero })

		expect(eventHeroSources(event)).toEqual({
			src: 'https://cdn.example/a/640.webp',
			srcset:
				'https://cdn.example/a/640.webp 640w, https://cdn.example/a/960.webp 960w, https://cdn.example/a/1280.webp 1280w, https://cdn.example/a/1920.webp 1920w',
		})
	})

	it('is one image for a hero of one image', () => {
		const event = withFanart({
			artistHero: [{ url: 'https://cdn.example/a/500.webp', width: 500 }],
		})

		expect(eventHeroSources(event)).toEqual({
			src: 'https://cdn.example/a/500.webp',
			srcset: 'https://cdn.example/a/500.webp 500w',
		})
	})

	// @spec components/infrastructure/fan/web/global/concert-sheet "Artist has no hero"
	it('is undefined for an artist without a hero, whatever its background', () => {
		const event = withFanart({
			artistBackground: 'https://assets.fanart.tv/fanart/x.jpg',
		})

		expect(eventHeroSources(event)).toBeUndefined()
		expect(eventHeroSources(concert())).toBeUndefined()
		expect(eventHeroSources(withFanart({ artistHero: [] }))).toBeUndefined()
	})

	// @spec components/infrastructure/fan/web/global/concert-sheet "No request to the image catalog"
	it("never offers the image catalog's address", () => {
		const event = withFanart({
			artistBackground: 'https://assets.fanart.tv/fanart/x.jpg',
			artistHero: hero,
		})

		const sources = eventHeroSources(event)
		expect(`${sources?.src} ${sources?.srcset}`).not.toContain('fanart.tv')
	})
})

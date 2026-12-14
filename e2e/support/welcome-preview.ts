import { concertWire } from './concert-wire'
import { fakeId } from './fake-id'

/**
 * A date `offset` days after a month from now, in the shape of the wire's
 * `LocalDate`. The guest timetable hides dates before today, so a mocked
 * concert needs a date that stays ahead of the day the test runs.
 */
export function upcomingDate(offset: number): {
	year: number
	month: number
	day: number
} {
	const d = new Date()
	d.setDate(d.getDate() + 30 + offset)
	return { year: d.getFullYear(), month: d.getMonth() + 1, day: d.getDate() }
}

/**
 * The `ListByArtists` answer that makes Welcome show its guided demo: concerts
 * of six preview artists (PREVIEW_MIN_ARTISTS_WITH_CONCERTS is 5). The
 * performer ids must be those of `config.json` `previewArtistIds`, or no date
 * group resolves and Welcome falls back to its inline buttons.
 */
export function welcomePreviewBody(): string {
	const artists = [
		'019c8655-7a05-71ef-82b4-a4ac2494e29f',
		'019c8655-7a05-721d-b0a8-4c11724d5c90',
		'019c8655-7a05-71e9-9af5-e1cd4fbfd367',
		'019c899e-baff-7ecd-8af2-e8dc819e29e4',
		'019c8655-7a05-71f5-acd4-46157dcb0bec',
		'019c8655-7a05-722a-bdae-a89596378f90',
	]
	return JSON.stringify(
		concertWire({
			groups: artists.map((aid, i) => ({
				date: { value: upcomingDate(i) },
				home: [],
				nearby: [],
				away: [
					{
						id: { value: fakeId(`c-${aid}`) },
						performers: [
							{
								id: { value: aid },
								name: { value: `Artist ${i + 1}` },
								mbid: { value: '' },
							},
						],
						series: {
							id: { value: fakeId(`s-${aid}`) },
							title: { value: `Concert ${i + 1}` },
							sourceUrl: { value: '' },
						},
						localDate: { value: upcomingDate(i) },
						venue: {
							name: { value: `Venue ${i + 1}` },
							adminArea: { value: 'JP-13' },
						},
					},
				],
			})),
		}),
	)
}

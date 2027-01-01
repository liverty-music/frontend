import { artistHue } from '../../src/adapter/view/artist-colors'
import type { Concert, DateGroup } from '../../src/entities/concert'

/** Create a minimal Concert for testing. */
export function makeConcert(
	overrides: Partial<Concert> & Pick<Concert, 'id'>,
): Concert {
	const artistName = overrides.artistName ?? 'Test Artist'
	return {
		artistName: 'Test Artist',
		artistId: 'artist-1',
		performers: [{ id: '', name: 'Test Artist' }],
		venueName: 'Test Venue',
		locationLabel: 'Tokyo',
		date: new Date('2026-04-01T19:00:00'),
		startTime: '19:00',
		title: 'Test Concert',
		sourceUrl: 'https://example.com',
		isFirstParty: false,
		hypeLevel: 'home',
		matched: false,
		artistHue: artistHue(artistName),
		...overrides,
	}
}

/** Create a DateGroup with one event per lane for testing. */
export function makeDateGroup(overrides?: Partial<DateGroup>): DateGroup {
	return {
		dateKey: '2026-04-01',
		isFirstOfMonth: false,
		home: [makeConcert({ id: 'h1', matched: true })],
		nearby: [makeConcert({ id: 'n1', artistName: 'Nearby Artist' })],
		away: [makeConcert({ id: 'a1', artistName: 'Away Artist' })],
		...overrides,
	}
}

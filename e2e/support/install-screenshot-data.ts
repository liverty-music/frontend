/**
 * The data the install dialog's screenshots are rendered from, in its wire
 * (Connect JSON) shape. `scripts/capture-install-screenshot-data.ts` writes it
 * from the prod public API; `e2e/install-screenshots/` reads it.
 */

/** Where the captured data is committed, relative to the frontend root. */
export const FIXTURE_PATH = 'e2e/support/data/install-screenshots.json'

export interface WireId {
	value: string
}

export interface WireArtist {
	id: WireId
	name: { value: string }
	[field: string]: unknown
}

export interface WireDate {
	value: { year: number; month: number; day: number }
}

export interface WireConcert {
	event: {
		id: WireId
		seriesId: WireId
		localDate: WireDate
		startTime?: { value: { hours?: number; minutes?: number } }
		[field: string]: unknown
	}
	artistIds: WireId[]
}

export interface WireGroup {
	date: WireDate
	home?: WireConcert[]
	nearby?: WireConcert[]
	away?: WireConcert[]
}

export interface WireSeries {
	id: WireId
	title: { value: string }
	organizerId?: WireId
	[field: string]: unknown
}

export interface InstallScreenshotData {
	/** When the data was read from prod, RFC 3339. */
	capturedAt: string
	/** The welcome preview's artists, in prod `config.json` order. */
	previewArtists: { id: string; name: string }[]
	/** One record per preview artist, in the same order. */
	artists: WireArtist[]
	/** The artists Discovery's field shows a first visit, in ListTop's order. */
	discoveryArtists: WireArtist[]
	/** The `ConcertService.ListByArtists` response for all of them. */
	shows: {
		groups: WireGroup[]
		series: WireSeries[]
		artists: WireArtist[]
	}
}

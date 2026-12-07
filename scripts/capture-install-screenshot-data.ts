/**
 * Capture the data of the install dialog's screenshots from production, as
 * prod lists it now: the welcome preview's artists and their shows, and the
 * artists Discovery shows a first visit.
 *
 * Read-only and without sign-in. It must not call `ArtistService.Search`,
 * which registers every unregistered catalog match in production.
 *
 * Run through `npm run screenshots:install`, which renders the screenshots
 * from the captured data afterwards.
 */

import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import {
	FIXTURE_PATH,
	type InstallScreenshotData,
	type WireArtist,
} from '../e2e/support/install-screenshot-data'
import {
	dedupById,
	displayCapacityFor,
} from '../src/services/bubble-invariants'

const APP_ORIGIN = 'https://liverty-music.app'
const API_ORIGIN = 'https://api.liverty-music.app'
/** The width of the screenshots, in CSS px. */
const SCREEN_WIDTH = 412
/**
 * Liverty Music Band, the Artist of the production E2E checks
 * (`docs/prod-e2e-fixtures.md`): ListTop returns it, and it is no act to show
 * a fan who is deciding to install.
 */
const TEST_ARTIST_ID = '01a16d79-1fe5-7825-9fb0-dd6818f202f0'
/** The home the welcome preview lists its concerts for. */
const PREVIEW_HOME = { countryCode: 'JP', level1: 'JP-13' }

async function readJson<T>(url: string, init?: RequestInit): Promise<T> {
	const response = await fetch(url, {
		...init,
		signal: AbortSignal.timeout(30_000),
	})
	if (!response.ok) {
		throw new Error(`${url}: ${response.status} ${await response.text()}`)
	}
	return (await response.json()) as T
}

/** Call a public RPC of the prod API with the Connect protocol's JSON form. */
function call<T>(method: string, request: object): Promise<T> {
	return readJson<T>(`${API_ORIGIN}/liverty_music.rpc.${method}`, {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify(request),
	})
}

const config = await readJson<{
	previewArtistIds: string[]
	previewArtistNames: string[]
}>(`${APP_ORIGIN}/config.json`)
const { previewArtistIds: ids, previewArtistNames: names } = config
if (!ids?.length || ids.length !== names?.length) {
	throw new Error('prod config.json has no matching preview artist lists')
}
const previewArtists = ids.map((id, i) => ({ id, name: names[i] as string }))

const shows = await call<Partial<InstallScreenshotData['shows']>>(
	'concert.v1.ConcertService/ListByArtists',
	{ artistIds: ids.map((value) => ({ value })), home: PREVIEW_HOME },
)
if (!shows.groups?.length || !shows.series?.length || !shows.artists?.length) {
	throw new Error('ListByArtists returned no show')
}

const top = await call<{ artists?: WireArtist[] }>(
	'artist.v1.ArtistService/ListTop',
	{ country: 'Japan', limit: 100 },
)
if (!top.artists?.length) throw new Error('ListTop returned no artist')
const listed = new Map(top.artists.map((a) => [a.id.value, a]))
// The field drops repeats of an id, name or mbid, so they are dropped here too:
// the screenshot waits for every recorded artist to be drawn.
const discoveryArtists = dedupById(
	top.artists
		.filter((a) => a.id.value !== TEST_ARTIST_ID)
		.map((a) => ({
			id: a.id.value,
			name: a.name.value,
			mbid: (a.mbid as { value?: string } | undefined)?.value ?? '',
		})),
)
	.slice(0, displayCapacityFor(SCREEN_WIDTH))
	.map(({ id }) => listed.get(id) as WireArtist)

const data: InstallScreenshotData = {
	capturedAt: new Date().toISOString(),
	previewArtists,
	// A preview artist ListTop does not return is drawn from its id and name,
	// as the welcome preview builds it.
	artists: previewArtists.map(
		({ id, name }) =>
			listed.get(id) ?? { id: { value: id }, name: { value: name } },
	),
	discoveryArtists,
	shows: {
		groups: shows.groups,
		series: shows.series,
		artists: shows.artists,
	},
}

mkdirSync(dirname(FIXTURE_PATH), { recursive: true })
writeFileSync(FIXTURE_PATH, `${JSON.stringify(data, null, '\t')}\n`)

const count = shows.groups.reduce(
	(n, g) =>
		n + (g.home?.length ?? 0) + (g.nearby?.length ?? 0) + (g.away?.length ?? 0),
	0,
)
console.log(
	`captured ${previewArtists.length} artists (${previewArtists.filter(({ id }) => listed.has(id)).length} from ListTop), ${discoveryArtists.length} artists of Discovery's field and ${count} shows to ${FIXTURE_PATH}`,
)

/**
 * A musical artist or group recorded in the system.
 * @source proto/liverty_music/entity/v1/artist.proto — Artist
 */
export interface Artist {
	readonly id: string
	readonly name: string
	readonly mbid: string
	readonly fanart?: ArtistFanart
	/**
	 * Whether the artist's MBID was checked against the music catalog's other
	 * artists of the same name. Following an `ambiguous` artist first asks the
	 * fan which of its recorded namesakes they mean. Absent on an artist not
	 * read from the server (a guest's follow stored before this field existed).
	 */
	readonly mbidStatus?: ArtistMbidStatus
	/** Prototype-only flag: marks a placeholder bubble shown during loading. */
	readonly isGhost?: true
}

/**
 * Whether an Artist's MBID was checked against its namesakes.
 * @source proto/liverty_music/entity/v1/artist.proto — ArtistMbidStatus
 */
export type ArtistMbidStatus = 'unverified' | 'verified' | 'ambiguous'

/**
 * A followed artist projected with the count of its upcoming concerts in the
 * loaded timetable set — drives the count-prefixed, count-sorted filter chips.
 */
export interface CountedArtist {
	id: string
	name: string
	count: number
}

/**
 * Community-curated artist images from fanart.tv.
 * @source proto/liverty_music/entity/v1/artist.proto — Fanart
 */
export interface ArtistFanart {
	readonly artistThumb?: string
	readonly artistBackground?: string
	readonly musicBanner?: string
}

/**
 * Extract the best background URL from an artist's fanart.
 */
export function bestBackgroundUrl(
	artist: Artist | undefined,
): string | undefined {
	return artist?.fanart?.artistBackground
}

/**
 * The path segment of fanart.tv's smaller copy that the hero requests:
 * `bigpreview` is at most 400 px wide, `preview` at most 200 px. One constant,
 * so a softer-but-lighter copy is a one-line change.
 */
export const FANART_PREVIEW_SEGMENT = 'bigpreview'

const FANART_IMAGE_HOST = 'assets.fanart.tv'

/**
 * The smaller copy fanart.tv publishes of an original image: the first path
 * segment `/fanart/` becomes `/<FANART_PREVIEW_SEGMENT>/` and the rest of the
 * address is kept. Any other address is returned unchanged.
 */
export function fanartPreviewUrl(url: string): string {
	let parsed: URL
	try {
		parsed = new URL(url)
	} catch {
		return url
	}
	if (parsed.hostname !== FANART_IMAGE_HOST) return url
	if (!parsed.pathname.startsWith('/fanart/')) return url
	parsed.pathname = `/${FANART_PREVIEW_SEGMENT}/${parsed.pathname.slice('/fanart/'.length)}`
	return parsed.toString()
}

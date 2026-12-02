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
	/**
	 * The app's own copies of the artist's best background image, narrowest
	 * first. Absent when the artist has no hero yet; the concert sheet shows no
	 * hero image then. The image catalog's own address (`artistBackground`) is
	 * never used as a replacement.
	 */
	readonly artistHero?: readonly ArtistHeroImage[]
}

/**
 * One copy of an artist's hero image.
 * @source proto/liverty_music/entity/v1/artist.proto — ArtistHeroImage
 */
export interface ArtistHeroImage {
	/** The address the copy is served at. */
	readonly url: string
	/** The width in pixels the copy is offered at. */
	readonly width: number
}

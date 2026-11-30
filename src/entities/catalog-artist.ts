/**
 * An artist as the music catalog records it, not a registered Artist: one of
 * the namesakes recorded for an Ambiguous Artist, among which a fan chooses
 * whom to follow.
 * @source proto/liverty_music/entity/v1/catalog_artist.proto — CatalogArtist
 */
export interface CatalogArtist {
	readonly mbid: string
	readonly name: string
	/** The knowledge base's name in Japanese (LiSA, リサ). */
	readonly localName?: string
	/** The knowledge base's short description in Japanese (日本の歌手). */
	readonly description?: string
	/** The catalog's note that tells it apart from its namesakes. */
	readonly disambiguation?: string
	/** ISO 3166-1 alpha-2 code of its country (JP, KR). */
	readonly country?: string
	/** The year its activity began. */
	readonly beginYear?: number
}

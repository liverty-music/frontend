import {
	ArtistMbidStatus,
	type Artist as ProtoArtist,
} from '@buf/liverty-music_schema.bufbuild_es/liverty_music/entity/v1/artist_pb.js'
import type { CatalogArtist as ProtoCatalogArtist } from '@buf/liverty-music_schema.bufbuild_es/liverty_music/entity/v1/catalog_artist_pb.js'
import type {
	Artist,
	ArtistFanart,
	ArtistMbidStatus as MbidStatus,
} from '../../../entities/artist'
import type { CatalogArtist } from '../../../entities/catalog-artist'

type ProtoFanart = NonNullable<ProtoArtist['fanart']>

export function artistFrom(proto: ProtoArtist): Artist {
	return {
		id: proto.id?.value ?? '',
		name: proto.name?.value ?? '',
		mbid: proto.mbid?.value ?? '',
		fanart: proto.fanart ? fanartFrom(proto.fanart) : undefined,
		mbidStatus: mbidStatusFrom(proto.mbidStatus),
	}
}

/** UNSPECIFIED, which the server never sends for a stored artist, is absent. */
function mbidStatusFrom(status: ArtistMbidStatus): MbidStatus | undefined {
	switch (status) {
		case ArtistMbidStatus.UNVERIFIED:
			return 'unverified'
		case ArtistMbidStatus.VERIFIED:
			return 'verified'
		case ArtistMbidStatus.AMBIGUOUS:
			return 'ambiguous'
		default:
			return undefined
	}
}

export function catalogArtistFrom(proto: ProtoCatalogArtist): CatalogArtist {
	return {
		mbid: proto.mbid?.value ?? '',
		name: proto.name?.value ?? '',
		localName: proto.localName?.value,
		description: proto.description?.value,
		disambiguation: proto.disambiguation?.value,
		country: proto.country?.value,
		beginYear: proto.begin?.value?.year || undefined,
	}
}

export function fanartFrom(proto: ProtoFanart): ArtistFanart {
	return {
		artistThumb: proto.artistThumb?.value,
		artistBackground: proto.artistBackground?.value,
		musicBanner: proto.musicBanner?.value,
	}
}

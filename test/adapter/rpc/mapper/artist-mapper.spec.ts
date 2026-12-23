// @vitest-environment node

import { ArtistMbidStatus } from '@buf/liverty-music_schema.bufbuild_es/liverty_music/entity/v1/artist_pb.js'
import { describe, expect, it } from 'vitest'

import {
	artistFrom,
	catalogArtistFrom,
	fanartFrom,
} from '../../../../src/adapter/rpc/mapper/artist-mapper'

describe('artistFrom', () => {
	it('maps all fields from proto to entity', () => {
		const proto = {
			id: { value: 'a1' },
			name: { value: 'Artist One' },
			mbid: { value: 'mbid-1' },
			fanart: {
				artistBackground: { value: 'bg.png' },
				artistThumb: { value: 'thumb.png' },
				musicBanner: { value: 'banner.png' },
			},
		}
		const result = artistFrom(proto as any)

		expect(result.id).toBe('a1')
		expect(result.name).toBe('Artist One')
		expect(result.mbid).toBe('mbid-1')
		expect(result.fanart?.artistBackground).toBe('bg.png')
	})

	it('handles undefined VOs gracefully', () => {
		const proto = {}
		const result = artistFrom(proto as any)

		expect(result.id).toBe('')
		expect(result.name).toBe('')
		expect(result.mbid).toBe('')
		expect(result.fanart).toBeUndefined()
	})

	it('handles null-ish id/name/mbid', () => {
		const proto = { id: undefined, name: null, mbid: undefined }
		const result = artistFrom(proto as any)

		expect(result.id).toBe('')
		expect(result.name).toBe('')
		expect(result.mbid).toBe('')
	})
})

describe('artistFrom mbidStatus', () => {
	it.each([
		[ArtistMbidStatus.UNVERIFIED, 'unverified'],
		[ArtistMbidStatus.VERIFIED, 'verified'],
		[ArtistMbidStatus.AMBIGUOUS, 'ambiguous'],
		[ArtistMbidStatus.UNSPECIFIED, undefined],
	])('maps %s to %s', (status, want) => {
		expect(artistFrom({ mbidStatus: status } as any).mbidStatus).toBe(want)
	})
})

describe('catalogArtistFrom', () => {
	it('maps the Japanese name, description, country and begin year', () => {
		const result = catalogArtistFrom({
			mbid: { value: 'm-jp' },
			name: { value: 'LiSA' },
			localName: { value: 'LiSA' },
			description: { value: '日本の歌手' },
			country: { value: 'JP' },
			begin: { value: { year: 1987, month: 0, day: 0 } },
		} as any)

		expect(result).toEqual({
			mbid: 'm-jp',
			name: 'LiSA',
			localName: 'LiSA',
			description: '日本の歌手',
			disambiguation: undefined,
			country: 'JP',
			beginYear: 1987,
		})
	})

	it('leaves out what the catalog and the knowledge base did not record', () => {
		const result = catalogArtistFrom({
			mbid: { value: 'm' },
			name: { value: 'Lisa' },
		} as any)

		expect(result.localName).toBeUndefined()
		expect(result.description).toBeUndefined()
		expect(result.country).toBeUndefined()
		expect(result.beginYear).toBeUndefined()
	})
})

describe('fanartFrom', () => {
	// @spec components/infrastructure/fan/web/global/timetable-grid "ListFollowed returns artist with fanart"
	it('maps all fanart fields', () => {
		const proto = {
			artistThumb: { value: 'thumb.png' },
			artistBackground: { value: 'bg.png' },
			musicBanner: { value: 'banner.png' },
		}
		const result = fanartFrom(proto as any)

		expect(result.artistThumb).toBe('thumb.png')
		expect(result.artistBackground).toBe('bg.png')
		expect(result.musicBanner).toBe('banner.png')
	})

	it('maps the hero images in the order the server sends them', () => {
		const result = fanartFrom({
			artistHero: {
				images: [
					{ url: { value: 'https://cdn.example/640.webp' }, width: 640 },
					{ url: { value: 'https://cdn.example/1920.webp' }, width: 1920 },
				],
			},
		} as any)

		expect(result.artistHero).toEqual([
			{ url: 'https://cdn.example/640.webp', width: 640 },
			{ url: 'https://cdn.example/1920.webp', width: 1920 },
		])
	})

	it('has no hero when the artist has none or its images have no address', () => {
		expect(fanartFrom({} as any).artistHero).toBeUndefined()
		expect(
			fanartFrom({ artistHero: { images: [] } } as any).artistHero,
		).toBeUndefined()
		expect(
			fanartFrom({ artistHero: { images: [{ width: 640 }] } } as any)
				.artistHero,
		).toBeUndefined()
	})

	// @spec components/infrastructure/fan/web/global/timetable-grid "ListFollowed returns artist without fanart"
	it('returns undefined for missing optional fields', () => {
		const result = fanartFrom({} as any)

		expect(result.artistThumb).toBeUndefined()
		expect(result.artistBackground).toBeUndefined()
		expect(result.musicBanner).toBeUndefined()
	})
})

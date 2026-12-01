// @vitest-environment node

import { describe, expect, it } from 'vitest'
import { FANART_PREVIEW_SEGMENT, fanartPreviewUrl } from './artist'

describe('fanartPreviewUrl', () => {
	// @spec components/infrastructure/fan/web/global/concert-sheet "Small copy requested"
	it('requests the smaller copy of an original on the fanart.tv image host', () => {
		expect(
			fanartPreviewUrl(
				'https://assets.fanart.tv/fanart/music/abc/artistbackground/x.jpg',
			),
		).toBe(
			`https://assets.fanart.tv/${FANART_PREVIEW_SEGMENT}/music/abc/artistbackground/x.jpg`,
		)
	})

	// @spec components/infrastructure/fan/web/global/concert-sheet "Other image host"
	it('returns an address that is not a fanart.tv original unchanged', () => {
		for (const url of [
			'https://example.com/fanart/music/x.jpg',
			'https://assets.fanart.tv/bigpreview/music/x.jpg',
			'not a url',
		]) {
			expect(fanartPreviewUrl(url)).toBe(url)
		}
	})
})

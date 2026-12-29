import { describe, expect, it } from 'vitest'

import {
	builtOutsideAssets,
	missingFonts,
	otherAppUrls,
	precachedUrls,
} from './verify-precache.lib'

describe('precachedUrls', () => {
	it('reads the manifest workbox-build injects', () => {
		const sw =
			'x([{"revision":"a","url":"index.html"},{"revision":null,"url":"assets/index-abc.js"}])'
		expect(precachedUrls(sw)).toEqual(['index.html', 'assets/index-abc.js'])
	})
})

describe('otherAppUrls', () => {
	it('flags both apps, their HTML, directories and entry chunks', () => {
		expect(
			otherAppUrls([
				'admin.html',
				'organizer.html',
				'assets/admin/x-1.js',
				'assets/organizer/y-1.css',
				'assets/admin-abc.js',
				'assets/organizer-abc.css',
			]),
		).toHaveLength(6)
	})

	it('passes the fan app, including names that merely contain the words', () => {
		expect(
			otherAppUrls([
				'index.html',
				'assets/index-abc.js',
				'assets/administrator-route-abc.js',
				'assets/organizers-route-abc.js',
			]),
		).toEqual([])
	})
})

describe('missingFonts', () => {
	it('names the fonts the manifest leaves out', () => {
		expect(
			missingFonts(
				['anton-a.woff2', 'anton-a.woff', 'fredoka-b.woff2', 'index-c.css'],
				['assets/anton-a.woff2', 'assets/index-c.css'],
			),
		).toEqual(['fredoka-b.woff2'])
	})
})

describe('builtOutsideAssets', () => {
	it('flags a built file at the root, not a page or a file of public/', () => {
		expect(
			builtOutsideAssets(
				[
					'index.html',
					'config-prefetch.js',
					'icons/icon.svg',
					'assets/index-abc.js',
					'water-cells-a-6t38zpry.webp',
				],
				['config-prefetch.js', 'icons/icon.svg'],
			),
		).toEqual(['water-cells-a-6t38zpry.webp'])
	})
})

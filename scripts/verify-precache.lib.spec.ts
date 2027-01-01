import { describe, expect, it } from 'vitest'

import {
	brandTypefaceUrls,
	missingFonts,
	offlinePages,
	otherAppUrls,
	outsideAssets,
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

	it('leaves out the brand typeface, which is not to be precached', () => {
		expect(missingFonts(['makapop-fixed-a1.woff2'], [])).toEqual([])
	})
})

describe('brandTypefaceUrls', () => {
	// @spec components/infrastructure/fan/web/global/design-tokens "Offline files"
	it('names the files of the brand typeface among the offline files', () => {
		expect(
			brandTypefaceUrls([
				'assets/anton-a.woff2',
				'assets/makapop-fixed-a1.woff2',
				'assets/makapop-119-b2.woff2',
			]),
		).toEqual(['assets/makapop-fixed-a1.woff2', 'assets/makapop-119-b2.woff2'])
	})
})

describe('outsideAssets', () => {
	it('flags every file outside assets/, a page or a file of public/ too', () => {
		expect(
			outsideAssets([
				'index.html',
				'config-prefetch.js',
				'icons/icon.svg',
				'assets/index-abc.js',
				'assets/offline-0a1b2c3d.html',
			]),
		).toEqual(['index.html', 'config-prefetch.js', 'icons/icon.svg'])
	})
})

describe('offlinePages', () => {
	it('finds the offline page', () => {
		expect(
			offlinePages(['assets/offline-0a1b2c3d.html', 'assets/offline-x.js']),
		).toEqual(['assets/offline-0a1b2c3d.html'])
	})
})

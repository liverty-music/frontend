import { randomFillSync } from 'node:crypto'
import { crc32, deflateSync } from 'node:zlib'

import { concertWire } from '../support/concert-wire'
import { expect, type Page, test } from '../support/test'
import { clickCard } from '../support/timetable'

/**
 * E2E tests for artist image UI integration.
 *
 * Verifies:
 * - 5.1: Event cards show the artist name as text, with or without fanart
 * - 5.2: Detail sheet shows the hero image when the artist has a hero, and asks
 *   for the width that fits the screen (Phone at three times density, Phone at
 *   twice density, Wide window at one times density, Hero with fewer images than
 *   the screen needs, No request to the image catalog)
 * - 5.3: Grid tiles show thumbnail background when available, gradient when not
 *
 * Uses completed onboarding + fake OIDC auth so the RPC path is exercised
 * (onboarding path returns store data without fanart URLs).
 */

// "5.2b" once failed with the sheet not open after the card was clicked, as
// sheet-close-url.spec.ts did, and passed on its retry, so keep the trace of a
// failed first run.
test.use({ trace: 'retain-on-first-failure' })

// Use data: URLs to bypass CSP (img-src 'self' data: blob:).
// 1x1 transparent PNGs with distinct colors for test identification.
const FANART_BG_URL =
	'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPj/HwADBwIAMCbHYQAAAABJRU5ErkJggg=='
const FANART_THUMB_URL =
	'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='

// The artist's hero: its own copies on the app's CDN, one per width. The
// catalog's own address (the artist's background) is also sent, to see that the
// sheet never requests it.
const CDN_HOST = 'https://cdn.liverty-music.app'
const CATALOG_BACKGROUND = 'https://assets.fanart.tv/fanart/music/x/bg.jpg'
const cdnHeroUrl = (width: number) =>
	`${CDN_HOST}/cdn/artists/a1/10361/${width}.webp`
const heroWire = (widths: number[], heroUrl: (width: number) => string) => ({
	images: widths.map((width) => ({
		url: { value: heroUrl(width) },
		width,
	})),
})
const FOUR_WIDTHS = [640, 960, 1280, 1920]
const ONE_PIXEL_PNG = Buffer.from(FANART_BG_URL.split(',')[1], 'base64')

/** Serves the hero's copies and records every request for an artist image. */
async function mockArtistImages(
	page: Page,
	delayMs = 0,
	body: Buffer = ONE_PIXEL_PNG,
): Promise<string[]> {
	const requested: string[] = []
	await page.route(`${CDN_HOST}/**`, async (route) => {
		requested.push(route.request().url())
		// A slow network: the answer comes after `delayMs`.
		if (delayMs > 0) await new Promise((done) => setTimeout(done, delayMs))
		return route.fulfill({
			status: 200,
			contentType: 'image/png',
			body,
		})
	})
	await page.route('https://assets.fanart.tv/**', (route) => {
		requested.push(route.request().url())
		return route.fulfill({
			status: 200,
			contentType: 'image/png',
			body: ONE_PIXEL_PNG,
		})
	})
	return requested
}

const tomorrow = new Date()
tomorrow.setDate(tomorrow.getDate() + 1)

/** FollowService.List response with mixed fanart data:
 *  - artist 1 (YOASOBI): has all fanart images
 *  - artist 2 (Vaundy): has no fanart
 *  - artist 3 (Ado): has only artist_thumb (no artist_background)
 */
function listFollowedResponse(
	heroWidths: number[],
	heroUrl: (width: number) => string,
) {
	return {
		artists: [
			{
				artist: {
					id: { value: '00000000-0000-4000-8000-a00000000001' },
					name: { value: 'YOASOBI' },
					mbid: { value: '00000000-0000-4000-8000-b00000000001' },
					fanart: {
						artistBackground: { value: CATALOG_BACKGROUND },
						artistThumb: { value: FANART_THUMB_URL },
						artistHero: heroWire(heroWidths, heroUrl),
					},
				},
				hype: 4, // AWAY
			},
			{
				artist: {
					id: { value: '00000000-0000-4000-8000-a00000000002' },
					name: { value: 'Vaundy' },
					mbid: { value: '00000000-0000-4000-8000-b00000000002' },
				},
				hype: 2, // HOME
			},
			{
				artist: {
					id: { value: '00000000-0000-4000-8000-a00000000003' },
					name: { value: 'Ado' },
					mbid: { value: '00000000-0000-4000-8000-b00000000003' },
					fanart: {
						artistThumb: { value: FANART_THUMB_URL },
					},
				},
				hype: 3, // NEARBY
			},
		],
	}
}

/** ConcertService.ListFollowed response with ProximityGroups for non-onboarding mode. */
function listByFollowerResponse() {
	return {
		groups: [
			{
				date: {
					value: {
						year: tomorrow.getFullYear(),
						month: tomorrow.getMonth() + 1,
						day: tomorrow.getDate(),
					},
				},
				home: [
					{
						id: { value: '00000000-0000-4000-8000-c10000000002' },
						performers: [
							{
								id: { value: '00000000-0000-4000-8000-a00000000002' },
								name: { value: 'Vaundy' },
								mbid: { value: '' },
							},
						],
						series: {
							id: { value: '00000000-0000-4000-8000-5e0000000002' },
							title: { value: 'Vaundy Tour 2026' },
						},
						localDate: {
							value: {
								year: tomorrow.getFullYear(),
								month: tomorrow.getMonth() + 1,
								day: tomorrow.getDate(),
							},
						},
						startTime: { value: { hours: 18 } },
						venue: {
							name: { value: 'Budokan' },
							adminArea: { value: 'JP-13' },
						},
						sourceUrl: { value: 'https://example.com/vaundy' },
					},
				],
				nearby: [],
				away: [
					{
						id: { value: '00000000-0000-4000-8000-c10000000001' },
						performers: [
							{
								id: { value: '00000000-0000-4000-8000-a00000000001' },
								name: { value: 'YOASOBI' },
								mbid: { value: '' },
							},
						],
						series: {
							id: { value: '00000000-0000-4000-8000-5e0000000001' },
							title: { value: 'YOASOBI Live 2026' },
							sourceUrl: { value: 'https://example.com/yoasobi' },
						},
						localDate: {
							value: {
								year: tomorrow.getFullYear(),
								month: tomorrow.getMonth() + 1,
								day: tomorrow.getDate(),
							},
						},
						startTime: { value: { hours: 19 } },
						venue: {
							name: { value: 'Zepp DiverCity' },
							adminArea: { value: 'JP-13' },
						},
					},
				],
			},
		],
	}
}

/** Mock all RPC routes with fanart-enriched data. */
async function mockRpcRoutes(
	page: Page,
	heroWidths: number[] = FOUR_WIDTHS,
	heroUrl = cdnHeroUrl,
): Promise<void> {
	await page.route('**/liverty_music.rpc.**', (route) => {
		const url = route.request().url()

		// UserService/Get: return a user with home area to skip region dialog
		if (url.includes('UserService/Get')) {
			return route.fulfill({
				status: 200,
				contentType: 'application/json',
				body: JSON.stringify({
					user: {
						id: { value: '00000000-0000-4000-8000-d00000000002' },
						email: { value: 'test@example.com' },
						home: {
							countryCode: 'JP',
							level1: 'JP-13',
						},
					},
				}),
			})
		}

		if (url.includes('ConcertService/ListFollowed')) {
			return route.fulfill({
				status: 200,
				contentType: 'application/json',
				body: JSON.stringify(concertWire(listByFollowerResponse())),
			})
		}

		if (url.includes('FollowService/List')) {
			return route.fulfill({
				status: 200,
				contentType: 'application/json',
				body: JSON.stringify(listFollowedResponse(heroWidths, heroUrl)),
			})
		}

		return route.fulfill({
			status: 200,
			contentType: 'application/json',
			body: JSON.stringify({}),
		})
	})
}

/**
 * Seed completed onboarding state with a fake OIDC user so the app uses
 * the RPC code path (which returns fanart URLs from the mocked
 * FollowService.List). UserStore reads the User with the mocked
 * UserService/Get, so it never reaches Create (unmocked here).
 *
 * NOTE: This function must be fully self-contained (no closures) because
 * Playwright serializes it via .toString() for addInitScript.
 */
function seedAuthenticatedState() {
	return () => {
		localStorage.setItem('onboardingComplete', 'true')
		localStorage.setItem('onboarding.celebrationShown', '1')

		// Fake OIDC user stored by oidc-client-ts WebStorageStateStore
		// Key format: {prefix}user:{authority}:{client_id} (default prefix: "oidc.")
		// MUST match runtime config in public/config.json (zitadelIssuer + zitadelClientId).
		const oidcKey =
			'oidc.user:https://auth.dev.liverty-music.app:371355407710421859'
		localStorage.setItem(
			oidcKey,
			JSON.stringify({
				id_token: 'fake-id-token',
				access_token: 'fake-access-token',
				token_type: 'Bearer',
				scope: 'openid profile email',
				profile: {
					sub: '00000000-0000-4000-8000-d00000000002',
					preferred_username: 'test@example.com',
					name: 'Test User',
				},
				expires_at: 9999999999,
			}),
		)
	}
}

// ---------------------------------------------------------------------------
// 5.1: Event Card Artist Name
// ---------------------------------------------------------------------------

test.describe('Event card artist name', () => {
	test.beforeEach(async ({ page }) => {
		await mockRpcRoutes(page)
		// OIDC discovery is stubbed globally by the shared `test` fixture.
		await page.addInitScript(seedAuthenticatedState())
	})

	test('5.1a: all cards show artist name as text', async ({ page }) => {
		await page.goto('/timetable')

		// Wait for event cards to render
		const cards = page.locator('[data-live-card]')
		await expect(cards.first()).toBeVisible({ timeout: 15_000 })

		// YOASOBI card shows text name
		const yoasobiCard = cards
			.filter({ has: page.locator('.artist-name', { hasText: 'YOASOBI' }) })
			.first()
		await expect(yoasobiCard).toBeVisible({ timeout: 5_000 })
		await expect(yoasobiCard.locator('.artist-name')).toHaveText('YOASOBI')
	})

	test('5.1b: artist without fanart shows text name', async ({ page }) => {
		await page.goto('/timetable')

		const cards = page.locator('[data-live-card]')
		await expect(cards.first()).toBeVisible({ timeout: 15_000 })

		// Vaundy card shows text name
		const vaundyCard = cards
			.filter({ has: page.locator('.artist-name', { hasText: 'Vaundy' }) })
			.first()
		await expect(vaundyCard).toBeVisible({ timeout: 5_000 })
		await expect(vaundyCard.locator('.artist-name')).toHaveText('Vaundy')
	})
})

// ---------------------------------------------------------------------------
// 5.2: Detail Sheet Hero Image
// ---------------------------------------------------------------------------

test.describe('Event detail sheet hero image', () => {
	test.beforeEach(async ({ page }) => {
		await mockRpcRoutes(page)
		// OIDC discovery is stubbed globally by the shared `test` fixture.
		await page.addInitScript(seedAuthenticatedState())
	})

	test('5.2a: detail sheet shows the hero image when the artist has a hero', async ({
		page,
	}) => {
		await mockArtistImages(page)
		await page.goto('/timetable')

		// Wait for cards and click the one with a hero (YOASOBI)
		const cards = page.locator('[data-live-card]')
		await expect(cards.first()).toBeVisible({ timeout: 15_000 })
		const yoasobiCard = cards
			.filter({ has: page.locator('.artist-name', { hasText: 'YOASOBI' }) })
			.first()
		await expect(yoasobiCard).toBeVisible({ timeout: 5_000 })
		await clickCard(yoasobiCard)

		// The image offers the hero's four widths for the whole screen width.
		const heroImg = page.locator('.sheet-hero-img')
		await expect(heroImg).toBeVisible({ timeout: 5_000 })
		await expect(heroImg).toHaveAttribute(
			'src',
			`${CDN_HOST}/cdn/artists/a1/10361/640.webp`,
		)
		await expect(heroImg).toHaveAttribute('sizes', '100vw')
		const srcset = (await heroImg.getAttribute('srcset')) ?? ''
		expect(srcset.split(', ').map((c) => c.split(' ')[1])).toEqual([
			'640w',
			'960w',
			'1280w',
			'1920w',
		])

		// Hero container should exist
		const heroSection = page.locator('.sheet-hero')
		await expect(heroSection).toBeVisible()

		// @spec components/infrastructure/fan/web/global/concert-sheet "Hero image with gradient fade"
		// The bottom edge fades into the sheet's colour: an overlay pinned to the
		// bottom whose background is a gradient ending in transparent.
		const fade = await heroSection.evaluate((el) => {
			const overlay = getComputedStyle(el, '::after')
			return {
				image: overlay.backgroundImage,
				bottom: overlay.insetBlockEnd,
				position: overlay.position,
			}
		})
		expect(fade.position).toBe('absolute')
		expect(fade.bottom).toBe('0px')
		expect(fade.image).toContain('linear-gradient')
		expect(fade.image).toMatch(/rgba\(0, 0, 0, 0\)|transparent/)
	})

	test('5.2b: detail sheet has no hero image when the artist has no hero', async ({
		page,
	}) => {
		await page.goto('/timetable')

		const cards = page.locator('[data-live-card]')
		await expect(cards.first()).toBeVisible({ timeout: 15_000 })

		// Click a card without fanart (Vaundy)
		const textCards = cards.filter({ has: page.locator('.artist-name') })
		await clickCard(textCards.first())

		// Detail sheet should open without hero section
		const sheetContent = page.locator('.sheet-content')
		await expect(sheetContent).toBeVisible({ timeout: 5_000 })

		const heroSection = page.locator('.sheet-hero')
		await expect(heroSection).toHaveCount(0)
	})
})

// ---------------------------------------------------------------------------
// 5.2d: the hero image arrives gently
// ---------------------------------------------------------------------------

/**
 * Records the hero image's opacity on every frame, from the moment the image
 * is inserted (a mutation, before its load event), into `window.__heroOpacity`,
 * and whether the image was already loaded then.
 */
async function watchHeroOpacity(page: Page): Promise<void> {
	await page.evaluate(() => {
		const w = window as unknown as {
			__heroOpacity: number[]
			__heroCompleteAtFirst?: boolean
		}
		w.__heroOpacity = []
		const sample = () => {
			const img = document.querySelector<HTMLImageElement>('.sheet-hero-img')
			if (!img) return
			w.__heroCompleteAtFirst ??= img.complete && img.naturalWidth > 0
			w.__heroOpacity.push(Number(getComputedStyle(img).opacity))
		}
		new MutationObserver(sample).observe(document.body, {
			childList: true,
			subtree: true,
		})
		const tick = () => {
			sample()
			requestAnimationFrame(tick)
		}
		requestAnimationFrame(tick)
	})
}

/**
 * An uncompressible RGB image of `width` x `height`: what a photo costs the
 * browser to decode and upload, which a flat image does not.
 */
function noisePng(width: number, height: number): Buffer {
	const rows = Buffer.alloc((width * 3 + 1) * height)
	for (let y = 0; y < height; y++) {
		randomFillSync(rows, y * (width * 3 + 1) + 1, width * 3)
	}
	return rgbPng(width, height, rows)
}

/** A black image of `width` x `height`, small enough for a `data:` URL. */
const flatPng = (width: number, height: number) =>
	rgbPng(width, height, Buffer.alloc((width * 3 + 1) * height))

/** A PNG of RGB `rows`, each led by its filter byte. */
function rgbPng(width: number, height: number, rows: Buffer): Buffer {
	const chunk = (type: string, data: Buffer) => {
		const head = Buffer.alloc(4)
		head.writeUInt32BE(data.length)
		const body = Buffer.concat([Buffer.from(type), data])
		const crc = Buffer.alloc(4)
		crc.writeUInt32BE(crc32(body))
		return Buffer.concat([head, body, crc])
	}
	const header = Buffer.alloc(13)
	header.writeUInt32BE(width, 0)
	header.writeUInt32BE(height, 4)
	header.set([8, 2, 0, 0, 0], 8)
	return Buffer.concat([
		Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
		chunk('IHDR', header),
		chunk('IDAT', deflateSync(rows, { level: 1 })),
		chunk('IEND', Buffer.alloc(0)),
	])
}

/** Whether the hero was already loaded when the sheet put it on the page. */
const heroCompleteAtFirst = (page: Page) =>
	page.evaluate(
		() =>
			(window as unknown as { __heroCompleteAtFirst?: boolean })
				.__heroCompleteAtFirst,
	)

const heroOpacities = (page: Page) =>
	page.evaluate(
		() => (window as unknown as { __heroOpacity: number[] }).__heroOpacity,
	)

test.describe('Event detail sheet hero image arrival', () => {
	test.beforeEach(async ({ page }) => {
		await mockRpcRoutes(page)
		await page.addInitScript(seedAuthenticatedState())
	})

	const openYoasobi = async (page: Page) => {
		const yoasobi = page
			.locator('[data-live-card]')
			.filter({ has: page.locator('.artist-name', { hasText: 'YOASOBI' }) })
			.first()
		await clickCard(yoasobi)
	}

	// @spec components/infrastructure/fan/web/global/concert-sheet "Image fades in after decoding"
	test('5.2d: the hero fades in over its skeleton when it arrives from a slow network', async ({
		page,
	}) => {
		await mockArtistImages(page, 800)
		await page.goto('/timetable')
		await expect(page.locator('[data-live-card]').first()).toBeVisible({
			timeout: 15_000,
		})
		await watchHeroOpacity(page)

		await openYoasobi(page)
		await expect(page.locator('.sheet-hero-img')).toHaveCSS('opacity', '1', {
			timeout: 10_000,
		})

		expect(await heroCompleteAtFirst(page)).toBe(false)
		const seen = await heroOpacities(page)
		expect(seen[0]).toBe(0)
		expect(seen.some((o) => o > 0.05 && o < 0.95)).toBe(true)
	})

	test('5.2f: the hero still fades in when a photo costs a slow phone its first frame', async ({
		page,
		context,
	}, testInfo) => {
		// The photo decodes and uploads at 6x CPU throttling: well over the default 30 s on a loaded runner.
		test.setTimeout(90_000)
		await mockArtistImages(page, 300, noisePng(1280, 720))
		await page.goto('/timetable')
		await expect(page.locator('[data-live-card]').first()).toBeVisible({
			timeout: 30_000,
		})
		await watchHeroOpacity(page)
		// Slow only what is under test: opening the sheet and the photo.
		const cdp = await context.newCDPSession(page)
		await cdp.send('Emulation.setCPUThrottlingRate', { rate: 6 })

		await openYoasobi(page)
		await expect(page.locator('.sheet-hero-img')).toHaveCSS('opacity', '1', {
			timeout: 60_000,
		})

		const seen = await heroOpacities(page)
		await testInfo.attach('hero-opacities', {
			body: JSON.stringify(seen),
			contentType: 'application/json',
		})
		expect(seen[0]).toBe(0)
		expect(seen.some((o) => o > 0.05 && o < 0.95)).toBe(true)
	})

	// @spec components/infrastructure/fan/web/global/concert-sheet "Image fades in after decoding"
	test('5.2e: the hero fades in when the browser already has the image', async ({
		page,
	}) => {
		// A `data:` image, because a mocked request cannot be cached: Playwright
		// turns the browser's cache off while `page.route` is on, and since
		// Chromium 161 that also stops it from reusing an image the page holds.
		const hero = `data:image/png;base64,${flatPng(640, 360).toString('base64')}`
		await mockRpcRoutes(page, FOUR_WIDTHS, () => hero)
		await page.goto('/timetable')
		await expect(page.locator('[data-live-card]').first()).toBeVisible({
			timeout: 15_000,
		})
		// The page keeps the decoded image: once it is garbage-collected the
		// browser may drop it from memory.
		await page.evaluate(async (url) => {
			const image = new Image()
			image.src = url
			await image.decode()
			;(window as unknown as { __heldImage: unknown }).__heldImage = image
		}, hero)

		await watchHeroOpacity(page)
		await openYoasobi(page)
		await expect(page.locator('.sheet-hero-img')).toHaveCSS('opacity', '1', {
			timeout: 10_000,
		})

		// The image was there from the start, with no load to wait for.
		expect(await heroCompleteAtFirst(page)).toBe(true)
		const seen = await heroOpacities(page)
		expect(seen[0]).toBe(0)
		expect(seen.some((o) => o > 0.05 && o < 0.95)).toBe(true)
	})
})

// ---------------------------------------------------------------------------
// 5.2c: the hero asks for the width the screen needs
// ---------------------------------------------------------------------------

const SCREENS = [
	{
		scenario: 'Phone at three times density',
		viewport: { width: 390, height: 844 },
		scale: 3,
		widths: FOUR_WIDTHS,
		fetched: '1280.webp',
	},
	{
		scenario: 'Phone at twice density',
		viewport: { width: 390, height: 844 },
		scale: 2,
		widths: FOUR_WIDTHS,
		fetched: '960.webp',
	},
	{
		scenario: 'Wide window at one times density',
		viewport: { width: 1440, height: 900 },
		scale: 1,
		widths: FOUR_WIDTHS,
		fetched: '1920.webp',
	},
	{
		scenario: 'Hero with fewer images than the screen needs',
		viewport: { width: 390, height: 844 },
		scale: 3,
		widths: [500],
		fetched: '500.webp',
	},
]

for (const screen of SCREENS) {
	test.describe(`Hero width: ${screen.scenario}`, () => {
		test.use({
			viewport: screen.viewport,
			deviceScaleFactor: screen.scale,
		})

		test(`5.2c: fetches the ${screen.fetched} image and no other, and nothing from the image catalog`, async ({
			page,
		}) => {
			// Each iteration verifies its own scenario of these four:
			// @spec components/infrastructure/fan/web/global/concert-sheet "Phone at three times density"
			// @spec components/infrastructure/fan/web/global/concert-sheet "Phone at twice density"
			// @spec components/infrastructure/fan/web/global/concert-sheet "Wide window at one times density"
			// @spec components/infrastructure/fan/web/global/concert-sheet "Hero with fewer images than the screen needs"
			// @spec components/infrastructure/fan/web/global/concert-sheet "No request to the image catalog"
			const requested = await mockArtistImages(page)
			// The page's CSP (index.html) no longer lists the image catalog's host.
			const violations: string[] = []
			page.on('console', (message) => {
				if (message.text().includes('Content Security Policy'))
					violations.push(message.text())
			})
			await mockRpcRoutes(page, screen.widths)
			await page.addInitScript(seedAuthenticatedState())
			await page.goto('/timetable')

			const cards = page.locator('[data-live-card]')
			await expect(cards.first()).toBeVisible({ timeout: 15_000 })
			const yoasobi = cards
				.filter({ has: page.locator('.artist-name', { hasText: 'YOASOBI' }) })
				.first()
			// The cards settle after they appear; a tap in that moment is lost.
			await expect(async () => {
				await yoasobi.click()
				await expect(page.locator('.sheet-content')).toBeVisible({
					timeout: 1_500,
				})
			}).toPass({ timeout: 10_000 })

			await expect(
				page.locator('.sheet-hero .sheet-hero-img[data-state="loaded"]'),
			).toBeVisible({ timeout: 10_000 })
			expect(requested).toEqual([
				`${CDN_HOST}/cdn/artists/a1/10361/${screen.fetched}`,
			])
			expect(violations).toEqual([])
		})
	})
}

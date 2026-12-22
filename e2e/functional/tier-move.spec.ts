import { fakeId } from '../support/fake-id'
import { enterEditMode } from '../support/fan-shell'
import { expect, type Page, test } from '../support/test'

/**
 * Moving an artist on the Tier view with a finger: a finger that rests on a
 * card for a moment lifts it, and one that swipes at once scrolls the view.
 * Real touches need Chromium's DevTools protocol, which also applies
 * `touch-action` as a phone does.
 */

test.describe.configure({ timeout: 90_000 })
test.use({
	viewport: { width: 375, height: 667 },
	locale: 'ja-JP',
	hasTouch: true,
	isMobile: true,
})

const NAMES = ['YOASOBI', 'Vaundy', 'King Gnu']
const artistsOf = (names: string[]) =>
	names.map((name, i) => ({
		id: fakeId(`tier-move-${i}`),
		name,
		mbid: '',
	}))

async function openTierView(page: Page, count = 3): Promise<void> {
	const names = [
		...NAMES,
		...Array.from({ length: count - 3 }, (_, i) => `Artist number ${i}`),
	]
	const ARTISTS = artistsOf(names)
	await page.addInitScript((artists) => {
		localStorage.setItem('language', 'ja')
		localStorage.setItem('pwa.installed', 'true')
		localStorage.setItem('onboardingComplete', 'true')
		localStorage.setItem('onboarding.helpSeen:my-artists', '1')
		localStorage.setItem('guide.seen:myArtists.tier', '1')
		localStorage.setItem(
			'guest.followedArtists',
			JSON.stringify(artists.map((artist) => ({ artist, hype: 'nearby' }))),
		)
	}, ARTISTS)
	await page.route('**/liverty_music.rpc.**', (route) =>
		route.fulfill({
			status: 200,
			contentType: 'application/json',
			body: '{}',
		}),
	)
	await page.goto('/my-artists?view=tier')
	await expect(page.locator('tier-view .tier-artist')).toHaveCount(count, {
		timeout: 30_000,
	})
}

const centre = async (page: Page, selector: string) => {
	const box = await page.locator(selector).first().boundingBox()
	if (!box) throw new Error(`${selector} is not laid out`)
	return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
}

test('@spec components/infrastructure/fan/web/route/my-artists "Swiping over cards scrolls"', async ({
	page,
	browserName,
}) => {
	test.skip(browserName !== 'chromium', 'real touches need the CDP')
	// More cards than the screen holds, so that the view has a range to scroll.
	await openTierView(page, 30)
	const from = await centre(page, '[data-tier-row="nearby"] .tier-artist')
	const cdp = await page.context().newCDPSession(page)
	const touch = (type: string, point?: { x: number; y: number }) =>
		cdp.send('Input.dispatchTouchEvent', {
			type: type as 'touchStart',
			touchPoints: point ? [point] : [],
		})

	await touch('touchStart', from)
	for (let step = 1; step <= 8; step++) {
		await touch('touchMove', { x: from.x, y: from.y - step * 25 })
		// One frame per step, as a finger moves.
		await page.evaluate(() => new Promise(requestAnimationFrame))
	}
	await touch('touchEnd')

	await expect
		.poll(() => page.locator('tier-view').evaluate((el) => el.scrollTop))
		.toBeGreaterThan(0)
	await expect(page.locator('tier-view[data-moving]')).toHaveCount(0)
})

test('@spec components/infrastructure/fan/web/route/my-artists "Move after a short hold"', async ({
	page,
	browserName,
}) => {
	test.skip(browserName !== 'chromium', 'real touches need the CDP')
	await openTierView(page)
	await enterEditMode(page)
	const from = await centre(page, '[data-tier-row="nearby"] .tier-artist')
	const cdp = await page.context().newCDPSession(page)
	const touch = (type: string, point?: { x: number; y: number }) =>
		cdp.send('Input.dispatchTouchEvent', {
			type: type as 'touchStart',
			touchPoints: point ? [point] : [],
		})

	// The finger rests on the card, which is lifted when the hold is over: the
	// rows close into drop targets under it.
	await touch('touchStart', from)
	await expect(page.locator('tier-view[data-moving]')).toHaveCount(1)
	await touch('touchMove', { x: from.x + 10, y: from.y - 10 })
	await expect
		.poll(() => page.evaluate(() => document.getAnimations().length))
		.toBe(0)
	const to = await centre(page, '[data-tier-row="away"] .tier-band')
	for (let step = 1; step <= 8; step++) {
		await touch('touchMove', {
			x: from.x + 10 + ((to.x - from.x - 10) * step) / 8,
			y: from.y - 10 + ((to.y - from.y + 10) * step) / 8,
		})
	}
	await expect(page.locator('[data-tier-row="away"]')).toHaveAttribute(
		'data-over',
		'true',
	)
	await touch('touchEnd')

	await expect(page.locator('[data-tier-row="away"] .tier-artist')).toHaveText(
		'YOASOBI',
	)
	await expect(page.locator('tier-view[data-moving]')).toHaveCount(0)
})

test('@spec components/infrastructure/fan/web/route/my-artists "Swiping over cards in edit mode scrolls"', async ({
	page,
	browserName,
}) => {
	test.skip(browserName !== 'chromium', 'real touches need the CDP')
	await openTierView(page, 30)
	await enterEditMode(page)
	const from = await centre(page, '[data-tier-row="nearby"] .tier-artist')
	const cdp = await page.context().newCDPSession(page)
	const touch = (type: string, point?: { x: number; y: number }) =>
		cdp.send('Input.dispatchTouchEvent', {
			type: type as 'touchStart',
			touchPoints: point ? [point] : [],
		})

	// A finger that swipes at once scrolls the view and lifts no card.
	await touch('touchStart', from)
	for (let step = 1; step <= 8; step++) {
		await touch('touchMove', { x: from.x, y: from.y - step * 25 })
		await page.evaluate(() => new Promise(requestAnimationFrame))
	}
	await touch('touchEnd')

	await expect
		.poll(() => page.locator('tier-view').evaluate((el) => el.scrollTop))
		.toBeGreaterThan(0)
	await expect(page.locator('tier-view[data-moving]')).toHaveCount(0)
})

test('@spec components/infrastructure/fan/web/route/my-artists "Move after a short hold" (the view stays still)', async ({
	page,
	browserName,
}) => {
	test.skip(browserName !== 'chromium', 'real touches need the CDP')
	await openTierView(page, 30)
	await enterEditMode(page)
	const from = await centre(page, '[data-tier-row="nearby"] .tier-artist')
	const cdp = await page.context().newCDPSession(page)
	const touch = (type: string, point?: { x: number; y: number }) =>
		cdp.send('Input.dispatchTouchEvent', {
			type: type as 'touchStart',
			touchPoints: point ? [point] : [],
		})

	await touch('touchStart', from)
	await expect(page.locator('tier-view[data-moving]')).toHaveCount(1)
	const at = await page.locator('tier-view').evaluate((el) => el.scrollTop)
	for (let step = 1; step <= 8; step++) {
		await touch('touchMove', { x: from.x, y: from.y + step * 25 })
		await page.evaluate(() => new Promise(requestAnimationFrame))
	}

	expect(await page.locator('tier-view').evaluate((el) => el.scrollTop)).toBe(
		at,
	)
	await touch('touchEnd')
	await expect(page.locator('tier-view[data-moving]')).toHaveCount(0)
})

import { fakeId } from '../support/fake-id'
import { expect, type Page, test } from '../support/test'

/**
 * Moving an artist on the Tier view with a finger: the drag starts as soon as
 * the finger moves, with no long press. Real touches need Chromium's DevTools
 * protocol, which also applies `touch-action` as a phone does.
 */

test.describe.configure({ timeout: 90_000 })
test.use({
	viewport: { width: 375, height: 667 },
	locale: 'ja-JP',
	hasTouch: true,
	isMobile: true,
})

const ARTISTS = ['YOASOBI', 'Vaundy', 'King Gnu'].map((name, i) => ({
	id: fakeId(`tier-move-${i}`),
	name,
	mbid: '',
}))

async function openTierView(page: Page): Promise<void> {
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
	await expect(page.locator('tier-view .tier-artist')).toHaveCount(3, {
		timeout: 30_000,
	})
}

const centre = async (page: Page, selector: string) => {
	const box = await page.locator(selector).first().boundingBox()
	if (!box) throw new Error(`${selector} is not laid out`)
	return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
}

test('@spec components/infrastructure/fan/web/route/my-artists "Move with no long press"', async ({
	page,
	browserName,
}) => {
	test.skip(browserName !== 'chromium', 'real touches need the CDP')
	await openTierView(page)
	const from = await centre(page, '[data-tier-row="nearby"] .tier-artist')
	const to = await centre(page, '[data-tier-row="away"]')
	const cdp = await page.context().newCDPSession(page)
	const touch = (type: string, point?: { x: number; y: number }) =>
		cdp.send('Input.dispatchTouchEvent', {
			type: type as 'touchStart',
			touchPoints: point ? [point] : [],
		})

	// The finger moves at once.
	await touch('touchStart', from)
	for (let step = 1; step <= 8; step++) {
		await touch('touchMove', {
			x: from.x + ((to.x - from.x) * step) / 8,
			y: from.y + ((to.y - from.y) * step) / 8,
		})
	}
	await touch('touchEnd')

	await expect(page.locator('[data-tier-row="away"] .tier-artist')).toHaveText(
		'YOASOBI',
	)
	expect(await page.locator('tier-view').evaluate((el) => el.scrollTop)).toBe(0)
})

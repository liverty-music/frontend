import { fakeId } from '../support/fake-id'
import { flowShot } from '../support/flow-shot'
import { expect, type Page, test } from '../support/test'

/**
 * My Artists' Tier view in the real app: the swap tile, the address, moving an
 * artist by tapping and by dragging, and what stays on the device. A guest's
 * follows are kept on the device and the backend is mocked.
 */

test.describe.configure({ timeout: 90_000 })
test.use({ viewport: { width: 375, height: 812 }, locale: 'ja-JP' })

const CAPABILITY = 'components/infrastructure/fan/web/route/my-artists'

const ARTISTS = ['YOASOBI', 'Vaundy', 'King Gnu'].map((name, i) => ({
	id: fakeId(`tier-view-${i}`),
	name,
	mbid: '',
}))

async function open(page: Page, address = '/my-artists'): Promise<void> {
	await page.addInitScript((artists) => {
		if (sessionStorage.getItem('__seeded')) return
		sessionStorage.setItem('__seeded', '1')
		localStorage.setItem('language', 'ja')
		localStorage.setItem('pwa.installed', 'true')
		localStorage.setItem('onboardingComplete', 'true')
		localStorage.setItem('onboarding.celebrationShown', '1')
		localStorage.setItem('onboarding.helpSeen:my-artists', '1')
		localStorage.setItem('guest.home', 'JP-13')
		localStorage.setItem(
			'guest.followedArtists',
			JSON.stringify(artists.map((artist) => ({ artist, hype: 'nearby' }))),
		)
	}, ARTISTS)
	await page.route('**/liverty_music.rpc.**', (route) =>
		route.fulfill({ status: 200, contentType: 'application/json', body: '{}' }),
	)
	await page.goto(address)
}

const inRow = (page: Page, row: string) =>
	page.locator(`tier-view [data-tier-row="${row}"] .tier-artist-name`)

test(`@spec ${CAPABILITY} "Switching views"`, { tag: '@flow' }, async ({
	page,
}) => {
	await open(page)
	await expect(page.locator('.artist-row')).toHaveCount(3, { timeout: 30_000 })
	const length = await page.evaluate(() => history.length)

	await page.getByTestId('my-artists-swap').click()

	await expect(page).toHaveURL(/\/my-artists\?view=tier$/)
	await expect(inRow(page, 'nearby')).toHaveText([
		'YOASOBI',
		'Vaundy',
		'King Gnu',
	])
	expect(await page.evaluate(() => history.length)).toBe(length)
	await flowShot(page, 'My Artists: the Tier view')
})

test(`@spec ${CAPABILITY} "Move to AWAY by tapping"`, async ({ page }) => {
	await open(page, '/my-artists?view=tier')

	await page.getByRole('button', { name: 'Vaundy' }).click()
	await expect(page.getByRole('button', { name: 'Vaundy' })).toHaveAttribute(
		'aria-pressed',
		'true',
	)
	await page.getByTestId('tier-move-away').click()

	await expect(inRow(page, 'away')).toHaveText(['Vaundy'])
	await expect(page.locator('.snack-item')).toHaveCount(0)
	const stored = await page.evaluate(() =>
		JSON.parse(localStorage.getItem('guest.followedArtists') ?? '[]'),
	)
	expect(stored[1]).toMatchObject({ hype: 'away', hypeSetBy: 'fan' })
})

test(`@spec ${CAPABILITY} "Keep an artist off the image"`, async ({ page }) => {
	await open(page, '/my-artists?view=tier')
	await expect(inRow(page, 'nearby')).toHaveCount(3, { timeout: 30_000 })

	// Dragged with a mouse onto the last row.
	const chip = page.getByRole('button', { name: 'King Gnu' })
	const row = page.locator('tier-view [data-tier-row="excluded"]')
	await row.scrollIntoViewIfNeeded()
	const from = await chip.boundingBox()
	const to = await row.boundingBox()
	if (!from || !to) throw new Error('not on screen')
	await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
	await page.mouse.down()
	await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, {
		steps: 8,
	})
	await page.mouse.up()

	await expect(inRow(page, 'excluded')).toHaveText(['King Gnu'])
	await expect(page.locator('[data-tier-row="excluded"]')).toContainText(
		'Nearby',
	)
	// Kept on the device: it is still there after a reload.
	await page.reload()
	await expect(inRow(page, 'excluded')).toHaveText(['King Gnu'], {
		timeout: 30_000,
	})
})

const STORY = 'stories/recommend-liverty-music-to-a-friend'

test(`@spec ${STORY} "The friend makes a tier list first"`, {
	tag: '@flow',
}, async ({ page }) => {
	await page.addInitScript((artists) => {
		if (sessionStorage.getItem('__seeded')) return
		sessionStorage.setItem('__seeded', '1')
		localStorage.setItem('language', 'ja')
		localStorage.setItem('pwa.installed', 'true')
		for (const screen of ['discovery', 'timetable', 'my-artists']) {
			localStorage.setItem(`onboarding.helpSeen:${screen}`, '1')
		}
		localStorage.setItem('guest.home', 'JP-13')
		localStorage.setItem(
			'guest.followedArtists',
			JSON.stringify(artists.map((artist) => ({ artist, hype: 'nearby' }))),
		)
		navigator.canShare = () => true
		navigator.share = async () => {}
	}, ARTISTS)
	await page.route('**/liverty_music.rpc.**', (route) =>
		route.fulfill({ status: 200, contentType: 'application/json', body: '{}' }),
	)

	// The friend opens the shared address and leaves Welcome.
	await page.goto('/welcome?utm_source=share&utm_medium=fan&utm_campaign=tier')
	await page.getByTestId('welcome-get-started').click()
	await expect(page).toHaveURL(/\/discovery/, { timeout: 30_000 })
	await page.locator('.nav-tab[data-nav="my-artists"]').click()
	await expect(page.locator('.artist-row')).toHaveCount(3)
	await page.getByTestId('my-artists-swap').click()
	await page.getByTestId('tier-share').click()
	await expect(page.getByTestId('share-preview')).toHaveAttribute(
		'data-state',
		'ready',
		{ timeout: 15_000 },
	)
	await page.getByTestId('share-preview-share').click()

	await expect(page).toHaveURL(/\/timetable/)
	// The preview did not stay over the next screen.
	await expect(page.getByTestId('share-preview')).toBeHidden()
	await flowShot(page, 'Timetable: after the friend shared the tier list')
})

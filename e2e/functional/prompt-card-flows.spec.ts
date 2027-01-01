import { OIDC_AUTHORITY } from '../support/auth-mocks'
import { concertWire } from '../support/concert-wire'
import { fakeId } from '../support/fake-id'
import { mockFanRpc } from '../support/fan-auth'
import { fab, openShell, seedSignedInFan } from '../support/fan-shell'
import { flowShot } from '../support/flow-shot'
import { expect, type Page, test } from '../support/test'

/**
 * The offers that replace the bottom banners, walked as a fan sees them at a
 * 390 px phone: a guest's sign-up card on My Artists (closed, back after a hype
 * change, then Sign Up) and a signed-in fan's install offers (the Settings row,
 * the action menu item). Nothing is fixed above the navigation bar.
 */

test.describe.configure({ timeout: 90_000 })
test.use({ viewport: { width: 390, height: 844 }, locale: 'ja-JP' })

const CARD = 'components/infrastructure/fan/web/global/prompt-card'
const INSTALL = 'components/infrastructure/fan/web/global/home-screen-install'

const A = { id: fakeId('flow-artist-a'), name: 'Artist A', mbid: '' }

/** One concert of the followed artist, so the Timetable has a date row. */
function nextWeek() {
	const d = new Date()
	d.setDate(d.getDate() + 7)
	const localDate = {
		value: { year: d.getFullYear(), month: d.getMonth() + 1, day: d.getDate() },
	}
	return [
		{
			date: localDate,
			home: [
				{
					id: { value: fakeId('flow-concert') },
					performers: [{ id: { value: A.id }, name: { value: A.name } }],
					series: {
						id: { value: fakeId('flow-series') },
						title: { value: 'Live' },
					},
					localDate,
					venue: { name: { value: 'Zepp' }, adminArea: { value: 'JP-13' } },
				},
			],
			nearby: [],
			away: [],
		},
	]
}

const card = (page: Page, kind: 'sign_up' | 'install') =>
	page.locator(`.prompt-card[data-kind="${kind}"]`)

/** Nothing at the bottom of the screen but the navigation bar. */
async function expectNothingDocked(page: Page): Promise<void> {
	await expect(page.locator('.bottom-banner')).toHaveCount(0)
	const bar = await page.locator('bottom-nav-bar nav').boundingBox()
	if (!bar) throw new Error('no navigation bar')
	const above = await page.evaluate((barTop) => {
		const x = window.innerWidth / 2
		const el = document.elementFromPoint(x, barTop - 4)
		return el?.closest('.prompt-card') !== null
	}, bar.y)
	expect(above, 'a prompt card is fixed above the bar').toBe(false)
}

test(`@flow @spec ${CARD} "Closed card comes back after a hype change"`, async ({
	page,
}) => {
	await page.addInitScript(
		({ artist }) => {
			if (sessionStorage.getItem('__seeded')) return
			sessionStorage.setItem('__seeded', '1')
			localStorage.setItem('onboardingComplete', 'true')
			localStorage.setItem('onboarding.celebrationShown', '1')
			localStorage.setItem('onboarding.helpSeen:timetable', '1')
			localStorage.setItem('onboarding.helpSeen:my-artists', '1')
			localStorage.setItem('guest.home', 'JP-13')
			localStorage.setItem('pwa.installed', 'true')
			localStorage.setItem(
				'guest.followedArtists',
				JSON.stringify([{ artist, hype: 'nearby' }]),
			)
		},
		{ artist: A },
	)
	await mockFanRpc(page, {
		'ConcertService/ListByArtists': concertWire({ groups: nextWeek() }),
	})
	await page.goto('/timetable')

	// @spec components/infrastructure/fan/web/global/prompt-card "Guest on the Timetable after onboarding"
	const firstDate = page.locator('timetable-grid [data-date-key]').first()
	await expect(firstDate).toBeInViewport({ timeout: 30_000 })
	await expect(page.locator('.prompt-card')).toHaveCount(0)
	await flowShot(page, 'Timetable: the first date row is at the top')

	await page.goto('/my-artists')
	await expect(card(page, 'sign_up')).toBeVisible({ timeout: 30_000 })
	await flowShot(page, 'My Artists: the sign-up card opens the list')
	await expectNothingDocked(page)

	// @spec components/infrastructure/fan/web/global/prompt-card "Closing the card"
	await page.getByTestId('prompt-card-close').click()
	await expect(card(page, 'sign_up')).toHaveCount(0)
	await flowShot(page, 'My Artists: the card is closed')
	await page.evaluate(() => {
		const row = document.querySelector('[data-artist-rows] .artist-row')
		const dots = [...(row?.querySelectorAll<HTMLElement>('.hype-dot') ?? [])]
		const index = dots.findIndex((d) => d.dataset.level === 'home')
		const radios = row?.querySelectorAll<HTMLInputElement>(
			'input[type="radio"]',
		)
		radios?.[index].dispatchEvent(new Event('change', { bubbles: true }))
	})

	// @spec components/infrastructure/fan/web/global/prompt-card "Closed card comes back after a hype change"
	await expect(card(page, 'sign_up')).toBeVisible()
	// @spec components/infrastructure/fan/web/global/prompt-card "Guest on My Artists during onboarding"
	const box = await card(page, 'sign_up').boundingBox()
	const header = await page.locator('[data-hype-header]').boundingBox()
	if (!box || !header) throw new Error('no card or header')
	expect(box.y + box.height).toBeLessThanOrEqual(header.y)
	await flowShot(page, 'My Artists: the card is back after a hype change')
	// The card's action leaves for hosted login (the start source is checked in
	// sign-up-or-sign-in.spec.ts).
	let leftForLogin = false
	await page.route(`${OIDC_AUTHORITY}/oauth/v2/authorize**`, (route) => {
		leftForLogin = true
		return route.fulfill({ contentType: 'text/html', body: '<p>login</p>' })
	})
	await page.getByTestId('prompt-card-action').click()
	await expect.poll(() => leftForLogin).toBe(true)
})

test(`@flow @spec ${INSTALL} "The places on Android"`, async ({ page }) => {
	await seedSignedInFan(page, { installOffer: true })
	await openShell(page, '/timetable')

	// The Timetable has no install card; its quest ticket offers installing.
	await expect(page.locator('timetable-route')).toBeVisible()
	await expect(page.locator('.prompt-card')).toHaveCount(0)
	await expectNothingDocked(page)

	// The action menu offers it before Settings.
	await fab(page).click()
	const install = page.locator(
		'action-menu .fab-item[data-action-id="add-to-home-screen"]',
	)
	await expect(install).toBeVisible()
	const ids = await page
		.locator('action-menu .fab-item')
		.evaluateAll((items) =>
			items.map((i) => (i as HTMLElement).dataset.actionId),
		)
	expect(ids.indexOf('add-to-home-screen')).toBe(ids.indexOf('settings') - 1)
	await flowShot(page, 'The action menu: Add to home screen before Settings')
	await fab(page).click()

	// Settings lists it first in its section.
	await page.goto('/settings')
	await expect(page.getByTestId('settings-add-to-home-screen')).toBeVisible({
		timeout: 30_000,
	})
	await flowShot(page, 'Settings: the Add to home screen row')
})

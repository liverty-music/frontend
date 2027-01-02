import { mockFanRpc } from '../support/fan-auth'
import { openShell, seedSignedInFan } from '../support/fan-shell'
import { expect, type Page, test } from '../support/test'

// The first page load compiles the app on the dev server; allow for it.
test.describe.configure({ timeout: 60_000 })
test.use({ viewport: { width: 390, height: 844 }, locale: 'ja-JP' })

/**
 * The auth hook gates routes on sign-in only: a guest roams every screen at
 * their addresses, and the timetable guides a guest with no follows toward
 * Discovery instead of redirecting. The backend is mocked.
 */

const STORY = 'stories/roam-app-as-guest'

/** A guest past onboarding with no follows. */
async function seedGuest(page: Page): Promise<void> {
	await page.addInitScript(() => {
		localStorage.setItem('onboardingComplete', 'true')
		localStorage.setItem('onboarding.celebrationShown', '1')
		localStorage.setItem('pwa.installed', 'true')
		localStorage.setItem('guest.home', 'JP-13')
		localStorage.setItem('language', 'ja')
	})
	await mockFanRpc(page)
}

/** Open `path` and wait for `route` to be displayed at that same address. */
async function expectServedAt(
	page: Page,
	path: string,
	route: string,
): Promise<void> {
	await page.goto(path)
	await expect(page.locator(route)).toBeVisible({ timeout: 30_000 })
	expect(new URL(page.url()).pathname).toBe(path)
}

test(`@spec ${STORY} "Authenticated user navigates to any route"`, async ({
	page,
}) => {
	await seedSignedInFan(page, { language: 'ja' })
	await openShell(page, '/timetable')
	await expectServedAt(page, '/tickets', 'tickets-route')
	await expectServedAt(page, '/settings', 'settings-route')
	await expectServedAt(page, '/my-artists', 'my-artists-route')
})

test(`@spec ${STORY} "Public route is always allowed"`, async ({ page }) => {
	await seedGuest(page)
	await expectServedAt(page, '/consent', 'consent-route')
	await expectServedAt(page, '/legal/terms', 'terms-route')
	await expectServedAt(page, '/sign-in-help', 'sign-in-help-route')
})

test(`@spec ${STORY} "Guest navigates to an application route"`, async ({
	page,
}) => {
	await seedGuest(page)
	await openShell(page, '/discovery')
	await expectServedAt(page, '/my-artists', 'my-artists-route')
	await expectServedAt(page, '/tickets', 'tickets-route')
	await expectServedAt(page, '/settings', 'settings-route')
	// Account-only controls are replaced at point of use, not by a redirect.
	await expect(page.getByTestId('settings-sign-in')).toBeVisible()
})

test(`@spec ${STORY} "Guest with no follows lands on the timetable"`, async ({
	page,
}) => {
	await seedGuest(page)
	await openShell(page, '/timetable')
	await expect(page.locator('timetable-route')).toBeVisible()
	await expect(page.getByTestId('discover-link')).toBeVisible({
		timeout: 30_000,
	})
	expect(new URL(page.url()).pathname).toBe('/timetable')
})

test('@spec components/infrastructure/fan/web/route/legal "Each document has its own route"', async ({
	page,
}) => {
	await seedGuest(page)
	await expectServedAt(page, '/legal/terms', 'terms-route')
	await expectServedAt(page, '/legal/privacy', 'privacy-route')
	await expectServedAt(page, '/legal/licenses', 'licenses-route')
})

test('@spec components/infrastructure/fan/web/route/legal "Privacy Policy URL is externally linkable"', async ({
	page,
}) => {
	// A first visit straight to the address: no in-app navigation before it.
	await seedGuest(page)
	await page.goto('/legal/privacy')
	await expect(page.locator('privacy-route')).toBeVisible({ timeout: 30_000 })
	await expect(
		page.locator('privacy-route').getByRole('heading', { level: 1 }),
	).toContainText('プライバシーポリシー')
	expect(new URL(page.url()).pathname).toBe('/legal/privacy')
})

test('@spec components/infrastructure/fan/web/route/legal "Consent notice and settings link to the in-app Privacy Policy"', async ({
	page,
}) => {
	// The settings half is covered by the settings-page "Legal links" test; this
	// is the consent notice's link.
	await seedGuest(page)
	await page.goto('/consent')
	await page
		.locator('consent-route')
		.getByRole('link', { name: 'プライバシーポリシー' })
		.click()
	await page.waitForURL((url) => url.pathname === '/legal/privacy')
	await expect(page.locator('privacy-route')).toBeVisible({ timeout: 30_000 })
})

// The card once zeroed its own top margin along with its rows' (`--flow-space: 0`
// on a child of a `flow`), and the intro ran into it.
test('The consent notice keeps the same space above and below its card', async ({
	page,
}) => {
	await seedGuest(page)
	await page.goto('/consent')
	const card = page.locator('consent-route .consent-card')
	await expect(card).toBeVisible({ timeout: 30_000 })
	const gaps = await card.evaluate((el) => {
		const box = el.getBoundingClientRect()
		const before = el.previousElementSibling?.getBoundingClientRect()
		const after = el.nextElementSibling?.getBoundingClientRect()
		return {
			above: box.top - (before?.bottom ?? Number.NaN),
			below: (after?.top ?? Number.NaN) - box.bottom,
		}
	})
	expect(gaps.above).toBeGreaterThan(0)
	expect(gaps.above).toBeCloseTo(gaps.below, 0)
})

test('@spec components/infrastructure/fan/web/route/legal "Guest opens the disclosure"', async ({
	page,
}) => {
	await seedGuest(page)
	await expectServedAt(
		page,
		'/legal/commercial-transactions',
		'commercial-transactions-route',
	)
	await expect(page.getByTestId('commercial-transactions-list')).toBeVisible()
	await expect(
		page.getByRole('heading', { name: '特定商取引法に基づく表記' }),
	).toBeVisible()
})

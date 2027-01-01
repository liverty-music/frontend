import { expect, type Page } from '@playwright/test'

import { leaveOpening } from '../support/welcome-screens'

/**
 * Opt the browser out of analytics before the app boots, so a run against
 * production sends no usage events. Intercepting the requests instead would
 * also catch the service worker's update check and break the app's boot.
 */
export async function optOutOfAnalytics(page: Page): Promise<void> {
	await page.addInitScript(() => {
		localStorage.setItem(
			'consent.state',
			JSON.stringify({ version: 2, analytics: false, sessionReplay: false }),
		)
	})
}

/**
 * Open Welcome as a new visitor and press its "pick your artists" call to
 * action, ending on Discovery.
 *
 * Where that button is depends on production data. When the preview artists
 * have concerts, the hero offers only the scroll affordance and the button
 * sits at the end of the guided demo; otherwise the hero shows it inline. The
 * preview loads after the hero renders, so the inline button can also be
 * replaced while it is being pressed.
 */
export async function openDiscoveryFromWelcome(page: Page): Promise<void> {
	await page.goto('/?lang=ja')
	await leaveOpening(page)
	const heroCta = page
		.locator('.welcome-hero-fallback')
		.getByTestId('welcome-get-started')
	const seePreview = page.getByTestId('welcome-see-preview')
	await expect(heroCta.or(seePreview)).toBeVisible({ timeout: 30_000 })

	if (await heroCta.isVisible()) {
		// The preview may replace the button before the press lands; only then
		// does the press fail. A press that lands always leads to Discovery.
		const pressed = await heroCta
			.click({ timeout: 5_000 })
			.then(() => true)
			.catch(() => false)
		if (pressed) {
			await expect(page).toHaveURL(/\/discovery/)
			return
		}
	}

	await seePreview.click()
	await page.locator('.welcome-notification-trigger').click()
	await page
		.getByTestId('welcome-timetable')
		.getByTestId('welcome-get-started')
		.click()
	await expect(page).toHaveURL(/\/discovery/)
}

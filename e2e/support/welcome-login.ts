import { expect, type Page } from '@playwright/test'

import { leaveOpening } from './welcome-screens'

/**
 * Press Welcome's "Log In" the way a fan does, from a freshly opened `/`.
 *
 * Where it is depends on production data. Without preview concerts the hero
 * shows it inline. With them the hero only offers to scroll to the guided demo,
 * and the button stands under the demo's timetable, which is built after its
 * notification is tapped (or has gone by itself).
 */
export async function pressWelcomeLogin(page: Page): Promise<void> {
	await leaveOpening(page)
	const login = page.getByTestId('welcome-login').first()
	const seePreview = page.getByTestId('welcome-see-preview')
	await expect(login.or(seePreview).first()).toBeVisible({ timeout: 60_000 })

	// The preview loads after the hero renders, so the inline button can give
	// way to the scroll offer while it is being pressed.
	if (!(await seePreview.isVisible())) {
		const pressed = await login
			.click({ timeout: 5_000 })
			.then(() => true)
			.catch(() => false)
		if (pressed) return
	}

	await seePreview.click()
	const timetable = page.getByTestId('welcome-timetable')
	const notification = page.locator('.welcome-notification-trigger')
	await expect(notification.or(timetable).first()).toBeVisible()
	if (await notification.isVisible()) {
		// It goes by itself after a while, which can beat the press.
		await notification.click({ timeout: 5_000 }).catch(() => {})
	}
	await timetable.getByTestId('welcome-login').click()
}

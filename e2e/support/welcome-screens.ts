import { expect, type Page } from '@playwright/test'

/**
 * Goes from Welcome's opening to Screen 1 by the opening's scroll control, as a
 * visitor does who leaves the film alone. The control is there 4 seconds after
 * the waiting picture, or at once where no film can be drawn. Only the screen in
 * view can be reached, so a test that presses something on Screen 1 or in the
 * demo comes here first.
 */
export async function leaveOpening(page: Page): Promise<void> {
	await page.getByTestId('welcome-opening-on').click({ timeout: 60_000 })
	// At rest: a clock a test stops during the glide would stop the page halfway.
	await expect
		.poll(
			() =>
				page
					.locator('welcome-route')
					.evaluate(
						(el) =>
							el.scrollTop === el.clientHeight && !el.style.scrollSnapType,
					),
			{ timeout: 15_000 },
		)
		.toBe(true)
	await expect(page.locator('welcome-hero:not([inert])')).toBeAttached()
}

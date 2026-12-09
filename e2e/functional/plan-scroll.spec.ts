import { openShell, seedSignedInFan } from '../support/fan-shell'
import { expect, test } from '../support/test'

/**
 * The Plan screen on a short phone screen: the plans below the first screen
 * are reached by scrolling the screen.
 */

// The first page load compiles the app on the dev server; allow for it.
test.describe.configure({ timeout: 60_000 })
test.use({ viewport: { width: 390, height: 560 }, locale: 'ja-JP' })

test(`@spec components/infrastructure/fan/web/route/plan "A short screen"`, async ({
	page,
}) => {
	await seedSignedInFan(page, { language: 'ja' })
	await openShell(page, '/settings/plan')
	await expect(page.getByTestId('plan-usage')).toBeVisible({ timeout: 30_000 })

	const plans = page.locator('plan-route')
	expect(await plans.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(
		true,
	)

	// The last plan's button is below the first screen until the screen scrolls.
	const last = page.getByRole('button', { name: 'このプランにする' }).last()
	await last.scrollIntoViewIfNeeded()
	await expect(last).toBeInViewport({ ratio: 1 })
	expect(await plans.evaluate((el) => el.scrollTop)).toBeGreaterThan(0)
})

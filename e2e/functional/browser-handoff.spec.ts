import { flowShot } from '../support/flow-shot'
import { expect, type Page, test } from '../support/test'

/**
 * A guest arriving from an X ad in X's in-app browser (a real build and a real
 * modal dialog: the unit tests stand in for both).
 */

// The first page load compiles the app on the dev server; allow for it.
test.describe.configure({ timeout: 90_000 })

const SPEC = 'components/infrastructure/fan/web/global/browser-handoff'
const X_ON_IPHONE =
	'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Twitter for iPhone/11.9'

test.use({
	userAgent: X_ON_IPHONE,
	viewport: { width: 375, height: 812 },
	hasTouch: true,
})

async function openWelcome(page: Page): Promise<void> {
	await page.addInitScript(() => localStorage.setItem('language', 'ja'))
	await page.route('**/liverty_music.rpc.**', (route) =>
		route.fulfill({
			status: 200,
			contentType: 'application/json',
			body: '{}',
		}),
	)
	await page.goto('/?utm_source=x&twclid=abc')
	await page.getByTestId('welcome-get-started').waitFor({ timeout: 60_000 })
}

test(`@spec ${SPEC} "iOS shows the way to Safari"`, {
	tag: '@flow',
}, async ({ page }) => {
	await openWelcome(page)

	await page.getByTestId('welcome-get-started').tap()

	const dialog = page.getByRole('dialog', { name: 'いつものブラウザで開こう' })
	await expect(dialog).toBeVisible()
	await expect(page).not.toHaveURL(/discovery/)
	await flowShot(page, 'the offer')

	await page.getByTestId('browser-handoff-open').tap()

	await expect(page.getByTestId('browser-handoff-steps')).toContainText(
		'Safari で開く',
	)
	// The address the guest is on, campaign and click values included.
	await expect(page.getByTestId('browser-handoff-address')).toContainText(
		'?utm_source=x&twclid=abc',
	)
	await flowShot(page, 'the way to Safari')
})

test(`@spec ${SPEC} "Continue here"`, async ({ page }) => {
	await openWelcome(page)
	await page.getByTestId('welcome-get-started').tap()

	await page.getByTestId('browser-handoff-continue').tap()

	await expect(page).toHaveURL(/\/discovery/)
	await expect(page.getByTestId('browser-handoff')).toBeHidden()
})

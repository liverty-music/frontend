import { mockFanRpc } from '../support/fan-auth'
import { openShell } from '../support/fan-shell'
import { flowShot } from '../support/flow-shot'
import { expect, type Page, test } from '../support/test'

// The first page load compiles the app on the dev server; allow for it.
test.describe.configure({ timeout: 60_000 })
test.use({ viewport: { width: 390, height: 844 }, locale: 'ja-JP' })

/** A guest on Settings tells a friend about the app, at a phone size. */

const SETTINGS = 'components/infrastructure/fan/web/route/settings'

async function openSettings(page: Page): Promise<void> {
	await page.addInitScript(() => {
		localStorage.setItem('onboardingComplete', 'true')
		localStorage.setItem('pwa.installed', 'true')
		localStorage.setItem('guest.home', 'JP-13')
		localStorage.setItem('language', 'ja')
	})
	await mockFanRpc(page)
	await openShell(page, '/settings')
	await page.getByTestId('settings-tell-friend').scrollIntoViewIfNeeded()
}

const welcomeAsAppShare = (page: Page) =>
	`${new URL(page.url()).origin}/welcome?utm_source=share&utm_medium=fan&utm_campaign=app`

test(
	`@spec ${SETTINGS} "Share the app from Settings"`,
	{
		tag: '@flow',
	},
	async ({ page }) => {
		// The share sheet is the system's, outside the page: record what it gets.
		await page.addInitScript(() => {
			navigator.share = async (data) => {
				;(window as { shared?: ShareData }).shared = data
			}
		})
		await openSettings(page)
		await flowShot(page, 'Settings: 友達に教える')

		await page.getByRole('button', { name: '友達に教える' }).click()

		await expect
			.poll(() =>
				page.evaluate(() => (window as { shared?: ShareData }).shared),
			)
			.toMatchObject({ title: 'Liverty Music', url: welcomeAsAppShare(page) })
	},
)

test(
	`@spec ${SETTINGS} "Browser without a share sheet"`,
	{
		tag: '@flow',
	},
	async ({ page, context }) => {
		await context.grantPermissions(['clipboard-read', 'clipboard-write'])
		await page.addInitScript(() => {
			Object.defineProperty(navigator, 'share', { value: undefined })
		})
		await openSettings(page)

		await page.getByRole('button', { name: '友達に教える' }).click()

		await expect(page.getByText('リンクをコピーしました')).toBeVisible()
		expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
			welcomeAsAppShare(page),
		)
		await flowShot(page, 'Settings: the address copied')
	},
)

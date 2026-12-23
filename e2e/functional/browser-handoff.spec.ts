import { flowShot } from '../support/flow-shot'
import { expect, type Page, test } from '../support/test'

/**
 * A visitor arriving from an ad in an app's in-app browser (a real build, a
 * real router and a real popover: the unit tests stand in for them).
 */

// The first page load compiles the app on the dev server; allow for it.
test.describe.configure({ timeout: 90_000 })

const SPEC = 'components/infrastructure/fan/web/global/browser-handoff'
const X_ON_ANDROID =
	'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/158.0.0.0 Mobile Safari/537.36 TwitterAndroid/12.50.0'

test.use({
	userAgent: X_ON_ANDROID,
	viewport: { width: 360, height: 700 },
	hasTouch: true,
})

async function open(page: Page, address: string): Promise<void> {
	await page.addInitScript(() => localStorage.setItem('language', 'ja'))
	await page.route('**/liverty_music.rpc.**', (route) =>
		route.fulfill({
			status: 200,
			contentType: 'application/json',
			body: '{}',
		}),
	)
	await page.goto(address)
}

test(
	`@spec ${SPEC} "Welcome inside an in-app browser"`,
	{
		tag: '@flow',
	},
	async ({ page }) => {
		await open(page, '/?utm_source=x&twclid=abc')

		const ticket = page.getByRole('dialog', {
			name: 'Welcome to Your Greatest Live Experience!!',
		})
		await expect(ticket).toBeVisible({ timeout: 60_000 })
		await expect(page.getByTestId('browser-handoff-steps')).toContainText(
			'ブラウザで開く',
		)
		await expect(page.getByTestId('welcome-get-started')).toHaveCount(0)
		// The address bar keeps what the visitor arrived with, which the app's own
		// "Open in browser" opens.
		await expect(page).toHaveURL(/\/\?utm_source=x&twclid=abc$/)

		await page.keyboard.press('Escape')
		await expect(ticket).toBeVisible()
		await flowShot(page, 'the entrance ticket')
	},
)

// X puts its menu in a bar over the bottom of the page, and the post below it
// covers what is lower still (seen on a Pixel, 2026-12-11).
test(`@spec ${SPEC} "X on Android points to the menu at the bottom"`, async ({
	page,
}) => {
	await open(page, '/')
	await expect(page.getByTestId('browser-handoff')).toBeVisible({
		timeout: 60_000,
	})

	const box = async (testid: string) => {
		const found = await page.getByTestId(testid).boundingBox()
		if (!found) throw new Error(`${testid} is not drawn`)
		return found
	}
	const steps = await box('browser-handoff-steps')
	const pointer = await box('browser-handoff-pointer')
	const copy = await box('browser-handoff-copy')

	expect(pointer.y).toBeGreaterThan(steps.y + steps.height)
	expect(copy.y + copy.height).toBeLessThan(steps.y)
})

test(`@spec ${SPEC} "Any other address inside an in-app browser"`, async ({
	page,
}) => {
	await open(page, '/concerts/019c8655-7a05-71ef-82b4-a4ac2494e29f')

	await expect(page.getByTestId('browser-handoff')).toBeVisible({
		timeout: 60_000,
	})
	await expect(page.getByRole('navigation')).toHaveCount(0)
})

test(`@spec ${SPEC} "Leaving an exempt screen"`, async ({ page }) => {
	await open(page, '/legal/privacy')
	await expect(page.getByRole('heading', { level: 1 })).toBeVisible({
		timeout: 60_000,
	})
	await expect(page.getByTestId('browser-handoff')).toBeHidden()

	await page.evaluate(() => {
		history.pushState(null, '', '/discovery')
		dispatchEvent(new PopStateEvent('popstate'))
	})

	await expect(page.getByTestId('browser-handoff')).toBeVisible({
		timeout: 60_000,
	})
	await expect(page).toHaveURL((url) => url.pathname === '/')
})

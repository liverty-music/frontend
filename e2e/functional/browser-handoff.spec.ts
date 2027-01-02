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

/** The screen's boxes at a phone size, with the ticket held still. */
async function layout(page: Page, width: number, height: number) {
	await page.setViewportSize({ width, height })
	await page.emulateMedia({ reducedMotion: 'reduce' })
	await open(page, '/')
	await expect(page.getByTestId('browser-handoff')).toBeVisible({
		timeout: 60_000,
	})
	return page.getByTestId('browser-handoff').evaluate(async (screen) => {
		await document.fonts.ready
		const box = (selector: string) => {
			const found = screen.querySelector(selector)
			if (!found) throw new Error(`${selector} is not drawn`)
			return found.getBoundingClientRect()
		}
		/** The lines of text in an element, whatever boxes it is made of. */
		const lines = (element: Element) => {
			const range = document.createRange()
			range.selectNodeContents(element)
			const middles = [...range.getClientRects()]
				.filter((rect) => rect.width > 0)
				.map((rect) => rect.top + rect.height / 2)
				.sort((a, b) => a - b)
			return middles.filter((y, i) => i === 0 || y - middles[i - 1] > 8).length
		}
		const ask = screen.querySelector('h2')
		if (!ask) throw new Error('the request is not drawn')
		const steps = [...screen.querySelectorAll('.handoff-do')]
		return {
			askLines: lines(ask),
			stepLines: steps.map(lines),
			// Nothing sticks out of its line, where the ticket would cut it.
			overflow: [ask, ...steps].map((e) => e.scrollWidth - e.clientWidth),
			above: box('.handoff-ticket').top,
			below: innerHeight - box('[data-testid="browser-handoff-copy"]').bottom,
		}
	})
}

test(`@spec ${SPEC} "Narrow phone"`, async ({ page }) => {
	const shown = await layout(page, 320, 568)

	expect(shown.askLines).toBe(2)
	expect(shown.stepLines).toEqual([1, 1])
	expect(shown.overflow).toEqual([0, 0, 0])
	// The screen scrolls to the copy control, and starts at the ticket's top.
	expect(shown.above).toBeGreaterThanOrEqual(0)
	expect(shown.below).toBeLessThan(0)
	const copy = page.getByTestId('browser-handoff-copy')
	await copy.scrollIntoViewIfNeeded()
	await expect(copy).toBeInViewport({ ratio: 1 })
})

test(`@spec ${SPEC} "Tall phone"`, async ({ page }) => {
	const shown = await layout(page, 412, 840)

	expect(shown.above).toBeGreaterThan(16)
	expect(Math.abs(shown.above - shown.below)).toBeLessThanOrEqual(1)
})

test.describe('in LINE', () => {
	test.use({
		userAgent:
			'Mozilla/5.0 (Linux; Android 14; Pixel 8; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/158.0.0.0 Mobile Safari/537.36 Line/15.0.0/IAB',
	})

	// The test browser keeps the page, as a LINE that does not hand over would.
	test(`@spec ${SPEC} "LINE keeps the page"`, async ({ page }) => {
		// Where the visitor was before, for the way back.
		await page.goto('/robots.txt')
		const loads: string[] = []
		page.on('request', (request) => {
			if (request.isNavigationRequest()) loads.push(request.url())
		})
		await open(page, '/?utm_source=line')

		await expect(page.getByTestId('browser-handoff-steps')).toBeVisible({
			timeout: 60_000,
		})
		await expect(page).toHaveURL(/\?utm_source=line&openExternalBrowser=1$/)
		expect(loads.map((url) => new URL(url).search)).toEqual([
			'?utm_source=line',
			'?utm_source=line&openExternalBrowser=1',
		])

		// Back leaves the app instead of asking LINE again.
		await page.goBack()
		await expect(page).toHaveURL(/\/robots\.txt$/)
	})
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

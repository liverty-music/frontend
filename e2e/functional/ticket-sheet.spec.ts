/// <reference path="../../src/close-watcher.d.ts" />
import type { Page } from '@playwright/test'
import { expect, test } from '../support/test'
import { mockBackend } from '../support/virtual-ticket-backend'

// The virtual ticket's sheet on a phone: it rises each time it is opened, a
// swipe on the ticket closes it, and going back closes it without leaving the
// page. Drawn as a sheet, as in Chrome 157 and later.
test.describe.configure({ timeout: 300_000 })
test.use({
	locale: 'ja-JP',
	viewport: { width: 390, height: 844 },
	hasTouch: true,
	isMobile: true,
	serviceWorkers: 'block',
	launchOptions: {
		args: [
			'--use-gl=swiftshader',
			'--enable-unsafe-swiftshader',
			'--ignore-gpu-blocklist',
			'--enable-blink-features=CanvasDrawElement',
		],
	},
})

const TICKETS = 'components/infrastructure/fan/web/route/tickets'
const SHEET = 'components/infrastructure/fan/web/global/bottom-sheet'

/** Keep the close watchers the page makes, to send one the back gesture. */
async function watchCloseRequests(page: Page): Promise<void> {
	await page.addInitScript(() => {
		const made: CloseWatcher[] = []
		const Native = window.CloseWatcher
		window.CloseWatcher = class extends Native {
			constructor(options?: CloseWatcherOptions) {
				super(options)
				made.push(this)
			}
		}
		Object.assign(window, {
			// What Android's back gesture does to the newest watcher.
			__back: () => made.at(-1)?.requestClose(),
		})
	})
}

async function open(page: Page): Promise<void> {
	await page.getByTestId('tickets-row').first().tap()
	await expect(page.locator('.virtual-ticket')).toHaveAttribute(
		'data-drawn',
		'true',
		{ timeout: 90_000 },
	)
}

async function touchDrag(page: Page, x: number, y: number, dy: number) {
	const cdp = await page.context().newCDPSession(page)
	const at = (type: string, offset?: number) =>
		cdp.send('Input.dispatchTouchEvent', {
			type: type as 'touchStart',
			touchPoints: offset === undefined ? [] : [{ x, y: y + offset }],
		})
	await at('touchStart', 0)
	for (let step = 1; step <= 15; step++) {
		await at('touchMove', (dy * step) / 15)
		// A frame between the moves, so they make a drag and not a jump.
		await page.evaluate(() => new Promise(requestAnimationFrame))
	}
	await at('touchEnd')
}

test(`@spec ${SHEET} "Back gesture closes the sheet"`, async ({ page }) => {
	await watchCloseRequests(page)
	await mockBackend(page)
	await page.goto('/tickets')
	await open(page)

	await page.evaluate(() => (window as unknown as { __back(): void }).__back())

	await expect(page.getByTestId('tickets-virtual')).toHaveCount(0)
	await expect(page).toHaveURL(/\/tickets$/)
})

test(`@spec ${TICKETS} "Swipe on the ticket"`, async ({ page }) => {
	await mockBackend(page)
	await page.goto('/tickets')
	await open(page)
	const body = page.locator('tickets-route dialog:popover-open .sheet-body')
	const box = await page.locator('.virtual-ticket-stage').boundingBox()
	if (!box) throw new Error('no ticket')
	const x = box.x + box.width / 2
	const y = box.y + box.height / 2

	// Up on the ticket scrolls the sheet's content; down again scrolls it back.
	await touchDrag(page, x, y, -200)
	await expect
		.poll(() => body.evaluate((el) => el.scrollTop))
		.toBeGreaterThan(0)
	await touchDrag(page, x, y - 200, 300)
	await expect.poll(() => body.evaluate((el) => el.scrollTop)).toBe(0)

	// A tap still turns the ticket, and the whole handle still closes the sheet,
	// its lower half included, which the drawing's canvas reaches.
	await page.touchscreen.tap(x, y)
	await expect(page.locator('.virtual-ticket-card')).toHaveAttribute(
		'data-side',
		'back',
		{ timeout: 30_000 },
	)
	const handle = await page
		.locator('tickets-route dialog:popover-open .handle-bar')
		.boundingBox()
	if (!handle) throw new Error('no handle')
	await page.touchscreen.tap(x, handle.y + handle.height - 4)
	await expect(page.getByTestId('tickets-virtual')).toHaveCount(0)

	// At the top of the dialog, a swipe down on the ticket closes it.
	await open(page)
	await touchDrag(page, x, y, 500)
	await expect(page.getByTestId('tickets-virtual')).toHaveCount(0)
})

test(`@spec ${TICKETS} "Opened again after it was closed"`, async ({
	page,
}) => {
	// Note, at each drawing canvas, whether the sheet was still rising.
	await page.addInitScript(() => {
		const rising: boolean[] = []
		Object.assign(window, { __risingAtDraw: rising })
		new MutationObserver((records) => {
			for (const node of records.flatMap((r) => [...r.addedNodes])) {
				if (!(node instanceof HTMLCanvasElement)) continue
				if (!node.matches('[class^="virtual-ticket-"], .ticket-front-canvas'))
					continue
				const body = node.closest('.sheet-body')
				rising.push(
					!!body?.getAnimations().some((a) => a.playState !== 'finished'),
				)
			}
		}).observe(document, { childList: true, subtree: true })
	})
	await mockBackend(page)
	await page.goto('/tickets')

	for (const _round of [1, 2, 3]) {
		await open(page)
		await page.keyboard.press('Escape')
		await expect(page.getByTestId('tickets-virtual')).toHaveCount(0)
	}

	const rising = await page.evaluate(
		() => (window as unknown as { __risingAtDraw: boolean[] }).__risingAtDraw,
	)
	expect(rising).toEqual([false, false, false])
})

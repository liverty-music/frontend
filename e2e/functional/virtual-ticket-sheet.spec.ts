import type { Page } from '@playwright/test'

import { expect, test } from '../support/test'
import { mockBackend } from '../support/virtual-ticket-backend'

// Software WebGL is slow, and drawing the whole ticket every frame slower.
test.describe.configure({ timeout: 300_000 })
// Chromium with software WebGL and HTML-in-Canvas, as in Chrome 157 and
// later: the ticket is drawn as a sheet, text included. In its own file
// because launch options start a new browser. The art-only drawing of other
// browsers is virtual-ticket-webgl.spec.ts.
test.use({
	locale: 'ja-JP',
	viewport: { width: 390, height: 844 },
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

/** Keep every canvas that gets a WebGL context, to count those in the page. */
async function watchContexts(page: Page): Promise<void> {
	await page.addInitScript(() => {
		const drawing = new Set<HTMLCanvasElement>()
		const get = HTMLCanvasElement.prototype.getContext as (
			...args: unknown[]
		) => unknown
		HTMLCanvasElement.prototype.getContext = function (
			this: HTMLCanvasElement,
			...args: unknown[]
		) {
			const context = get.apply(this, args)
			if (context && String(args[0]).startsWith('webgl')) drawing.add(this)
			return context
		} as typeof HTMLCanvasElement.prototype.getContext
		Object.assign(window, {
			__contextsInPage: () => [...drawing].filter((c) => c.isConnected).length,
		})
	})
}

function contextsInPage(page: Page): Promise<number> {
	return page.evaluate(() =>
		(
			window as unknown as { __contextsInPage: () => number }
		).__contextsInPage(),
	)
}

/**
 * The share of near-black pixels on the stub, where the sheet shows the
 * barcode and the performer's name on light paper. Without the front's text
 * in the drawing, the stub is bare paper.
 */
async function inkOnStub(page: Page): Promise<number> {
	const shot = await page.locator('.virtual-ticket-stage').screenshot()
	return page.evaluate(async (base64) => {
		const image = new Image()
		image.src = `data:image/png;base64,${base64}`
		await image.decode()
		const canvas = document.createElement('canvas')
		canvas.width = image.width
		canvas.height = image.height
		const context = canvas.getContext('2d')
		if (!context) return 0
		context.drawImage(image, 0, 0)
		const { data } = context.getImageData(
			image.width * 0.1,
			image.height * 0.8,
			image.width * 0.8,
			image.height * 0.14,
		)
		let dark = 0
		for (let i = 0; i < data.length; i += 4) {
			if (data[i] + data[i + 1] + data[i + 2] < 180) dark++
		}
		return dark / (data.length / 4)
	}, shot.toString('base64'))
}

test('a ticket drawn as a sheet uses one WebGL context, every time it is opened', async ({
	page,
}) => {
	// @spec components/infrastructure/fan/web/route/tickets "Opened again after it was closed"
	await watchContexts(page)
	await mockBackend(page)
	await page.goto('/tickets')
	const rows = page.getByTestId('tickets-row')
	await expect(rows).toHaveCount(2, { timeout: 30_000 })
	const sheet = page.getByTestId('tickets-virtual')
	const face = sheet.locator('.virtual-ticket')
	const card = sheet.locator('.virtual-ticket-card')

	for (const round of [1, 2]) {
		await rows.first().click()
		await expect(face, `drawn in round ${round}`).toHaveAttribute(
			'data-drawn',
			'true',
			{ timeout: 60_000 },
		)
		await expect(card).toHaveAttribute('data-sheeted', 'true')
		expect(await contextsInPage(page), `contexts in round ${round}`).toBe(1)
		// The text is part of the drawing, not only the art and the paper.
		await expect
			.poll(() => inkOnStub(page), { timeout: 90_000 })
			.toBeGreaterThan(0.05)

		const flip = sheet.getByTestId('virtual-ticket-flip')
		await flip.click({ timeout: 60_000 })
		await expect(card).toHaveAttribute('data-side', 'back', {
			timeout: 30_000,
		})
		await page.keyboard.press('Escape')
		await expect(sheet).toHaveCount(0, { timeout: 60_000 })
		expect(await contextsInPage(page), 'contexts after closing').toBe(0)
	}
})

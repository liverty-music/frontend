import { expect, test } from '../support/test'

/**
 * An out-of-gamut `oklch()` on a canvas draws the same pixel in Chromium and
 * WebKit, on the main thread and in a Worker (design-tokens "Artist colours";
 * the images and the bubbles paint the artist colours as `oklch()` strings).
 * `oklch(75% 0.3 210)` is outside sRGB, so the engine's clipping shows.
 * Runs in `functional` (Chromium) and `webkit-shell` (WebKit, iPhone 14): CI's
 * WebKit result is the evidence for Safari.
 */

test.describe.configure({ timeout: 60_000 })

const CAPABILITY = 'components/infrastructure/fan/web/global/design-tokens'
const COLOUR = 'oklch(75% 0.3 210)'
const EXPECTED = [0, 214, 255]
const TOLERANCE = 2

test(`@spec ${CAPABILITY} "Images use the same colours"`, {
	tag: '@webkit',
}, async ({ page }) => {
	await page.goto('/')
	const pixels = await page.evaluate(
		async ({ colour }) => {
			const paint = (
				canvas: OffscreenCanvas | HTMLCanvasElement,
				fill: string,
			) => {
				const ctx = canvas.getContext('2d') as OffscreenCanvasRenderingContext2D
				ctx.fillStyle = fill
				ctx.fillRect(0, 0, 4, 4)
				return Array.from(ctx.getImageData(1, 1, 1, 1).data)
			}
			const main = document.createElement('canvas')
			main.width = main.height = 4
			const source = `const paint = ${paint.toString()}
				self.onmessage = (e) => self.postMessage(paint(new OffscreenCanvas(4, 4), e.data.colour))`
			const worker = new Worker(
				URL.createObjectURL(new Blob([source], { type: 'text/javascript' })),
			)
			const inWorker = await new Promise<number[]>((resolve, reject) => {
				worker.onmessage = (e) => resolve(e.data)
				worker.onerror = (e) => reject(new Error(e.message))
				worker.postMessage({ colour })
			})
			worker.terminate()
			return { main: paint(main, colour), worker: inWorker }
		},
		{ colour: COLOUR },
	)
	for (const where of ['main', 'worker'] as const) {
		for (const [i, channel] of EXPECTED.entries()) {
			expect(
				Math.abs(pixels[where][i] - channel),
				`${where} channel ${i}: ${pixels[where]}`,
			).toBeLessThanOrEqual(TOLERANCE)
		}
	}
})

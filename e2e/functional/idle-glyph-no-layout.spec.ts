import { openShell, seedSignedInFan } from '../support/fan-shell'
import { expect, test } from '../support/test'

test.describe.configure({ timeout: 60_000 })
test.use({ viewport: { width: 412, height: 915 } })

const ACTION_MENU = 'components/infrastructure/fan/web/global/action-menu'
const IDLE_MS = 3000

test(`@spec ${ACTION_MENU} "Idle glyph sways"`, async ({ page }) => {
	await seedSignedInFan(page)
	await openShell(page, '/timetable')
	const cdp = await page.context().newCDPSession(page)
	await cdp.send('Performance.enable')
	const layouts = async () =>
		(await cdp.send('Performance.getMetrics')).metrics.find(
			(m) => m.name === 'LayoutCount',
		)?.value ?? 0

	/** The page's layout passes over an idle window, with the Animation setting as given. */
	const idleLayouts = async (animation: 'on' | 'off') => {
		await page.evaluate((value) => {
			document.documentElement.dataset.animation = value
		}, animation)
		// The sway has started (or stopped) on all three bars.
		await page.waitForFunction(
			(value) =>
				document
					.getAnimations()
					.filter(
						(a) =>
							a.playState === 'running' &&
							(a as CSSAnimation).animationName?.startsWith('fab-bar-sway'),
					).length === (value === 'on' ? 3 : 0),
			animation,
		)
		const before = await layouts()
		await page.evaluate(
			(ms) => new Promise((resolve) => setTimeout(resolve, ms)),
			IDLE_MS,
		)
		return (await layouts()) - before
	}

	const swaying = await idleLayouts('on')
	const still = await idleLayouts('off')
	// The sway moves the bars by `transform` alone, so it costs no layout pass
	// (an SVG shape's transform lays the page out on every frame it moves).
	expect(
		swaying,
		`layout passes in ${IDLE_MS} ms: ${swaying} swaying, ${still} still`,
	).toBeLessThanOrEqual(still + 2)
})

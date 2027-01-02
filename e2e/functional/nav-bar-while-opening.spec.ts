import { seedSignedInFan } from '../support/fan-shell'
import { expect, type Page, test } from '../support/test'

// The first page load compiles the app on the dev server; allow for it.
test.describe.configure({ timeout: 60_000 })

const BAR = 'components/infrastructure/fan/web/global/bottom-nav-bar'

/** Counts the navigation bars put on the page from its very start. */
async function countBars(page: Page): Promise<() => Promise<number>> {
	await page.addInitScript(() => {
		const seen = window as unknown as { __bars: number }
		seen.__bars = 0
		new MutationObserver((records) => {
			for (const { addedNodes } of records) {
				for (const node of addedNodes) {
					if (!(node instanceof Element)) continue
					if (node.matches('bottom-nav-bar')) seen.__bars++
					seen.__bars += node.querySelectorAll('bottom-nav-bar').length
				}
			}
		}).observe(document, { childList: true, subtree: true })
	})
	return () =>
		page.evaluate(() => (window as unknown as { __bars: number }).__bars)
}

// A guest never sees the navigation bar.
for (const address of ['/', '/welcome']) {
	test(`@spec ${BAR} "The app is opened on a fullscreen screen" (${address})`, async ({
		page,
	}) => {
		const bars = await countBars(page)
		await page.goto(address)
		await expect(page.locator('welcome-opening')).toBeAttached()
		expect(await bars()).toBe(0)
	})
}

// One bar, there from the start until the Timetable is displayed.
test(`@spec ${BAR} "A signed-in fan opens the root address"`, async ({
	page,
}) => {
	await seedSignedInFan(page)
	const bars = await countBars(page)
	// Welcome's file is held back, so no screen can have asked for the bar yet.
	const welcome = Promise.withResolvers<void>()
	await page.route(/\/welcome-route[-.]/, async (route) => {
		await welcome.promise
		await route.continue()
	})
	await page.goto('/', { waitUntil: 'commit' })
	await expect(page.locator('bottom-nav-bar')).toBeAttached({ timeout: 30_000 })
	welcome.resolve()
	await expect(page).toHaveURL(/\/timetable/)
	await expect(page.locator('timetable-route')).toBeAttached()
	expect(await bars()).toBe(1)
})

import {
	fab,
	nav,
	openShell,
	publishSnack,
	seedSignedInFan,
	settle,
} from '../support/fan-shell'
import { expect, type Page, test } from '../support/test'

// The first page load compiles the app on the dev server; allow for it.
test.describe.configure({ timeout: 60_000 })
test.use({ viewport: { width: 390, height: 844 } })

/**
 * The bottom navigation's presence for a guest during onboarding, the tab
 * targets the onboarding coach mark points at, and the bar on a 320 px screen
 * with the app's web font. The shell's grid and the bar under the first-visit
 * area dialog are checked in the app shell's stories (src/app-shell.stories.ts).
 */

const NAV = 'components/infrastructure/fan/web/global/bottom-nav-bar'

/** A guest; `onboarded` marks onboarding complete, `home` saves an area. */
async function seedGuest(
	page: Page,
	{ onboarded, home }: { onboarded: boolean; home: boolean },
): Promise<void> {
	await page.addInitScript(
		({ onboarded, home }) => {
			if (onboarded) localStorage.setItem('onboardingComplete', 'true')
			localStorage.setItem('onboarding.celebrationShown', '1')
			if (home) localStorage.setItem('guest.home', 'JP-13')
		},
		{ onboarded, home },
	)
	await page.route('**/liverty_music.rpc.**', (route) =>
		route.fulfill({ status: 200, contentType: 'application/json', body: '{}' }),
	)
}

test(`@spec ${NAV} "Navigation shown during onboarding (discover, timetable, my-artists)"`, async ({
	page,
}) => {
	await seedGuest(page, { onboarded: false, home: false })
	await page.goto('/discovery')
	await page.locator('discovery-route').waitFor({ timeout: 30_000 })

	await expect(nav(page)).toBeVisible()
	// No click prevention of its own on the bar.
	expect(
		await nav(page).evaluate((el) => getComputedStyle(el).pointerEvents),
	).not.toBe('none')
})

test(`@spec ${NAV} "Tap anywhere in the tab"`, async ({ page }) => {
	await seedSignedInFan(page)
	await openShell(page, '/timetable')
	const discover = page.locator('.nav-tab[data-nav="discovery"]')
	// The label, below the icon's pill, is part of the tab's target.
	await discover.locator('.nav-label').click()
	await page.waitForURL('**/discovery')
	await expect(discover).toHaveAttribute('data-active', 'true')
})

test(`@spec ${NAV} "Timetable icon data attribute for coach mark targeting"`, async ({
	page,
}) => {
	await seedGuest(page, { onboarded: true, home: true })
	await openShell(page, '/discovery')

	await expect(page.locator('.nav-tab[data-nav="timetable"]')).toHaveAttribute(
		'href',
		/timetable/,
	)
	await expect(page.locator('.nav-tab[data-nav="my-artists"]')).toHaveAttribute(
		'href',
		/my-artists/,
	)
})

/**
 * The bar's labels, the floating button and where a tap in each tab lands:
 * the label type, the space between neighbouring labels and between a label
 * and the FAB, and the tab hit by each point of a 48 px square centred on it
 * (its centre and the middle of each edge, as .storybook/target-size.ts
 * probes a target).
 */
async function navAt320(page: Page) {
	return page.evaluate(() => {
		const tabs = [...document.querySelectorAll<HTMLElement>('.nav-tab')]
		const labels = tabs.map((t) => t.querySelector('.nav-label') as HTMLElement)
		const boxes = labels.map((l) => l.getBoundingClientRect())
		const fabEl = document.querySelector(
			'action-menu .action-menu-toggle',
		) as HTMLElement
		const f = fabEl.getBoundingClientRect()
		const centre = { x: f.left + f.width / 2, y: f.top + f.height / 2 }
		// Distance from a label's box to the FAB's circle.
		const toFab = (r: DOMRect) =>
			Math.hypot(
				Math.max(r.left - centre.x, 0, centre.x - r.right),
				Math.max(r.top - centre.y, 0, centre.y - r.bottom),
			) -
			f.width / 2
		const half = 48 / 2 - 1
		return {
			fontSizes: labels.map((l) => getComputedStyle(l).fontSize),
			gaps: boxes.slice(1).map((b, i) => b.left - boxes[i].right),
			toFab: boxes.map(toFab),
			hits: tabs.flatMap((tab) => {
				const r = tab.getBoundingClientRect()
				const x = r.left + r.width / 2
				const y = r.top + r.height / 2
				return [
					[x, y],
					[x - half, y],
					[x + half, y],
					[x, y - half],
					[x, y + half],
				].map(([px, py]) => {
					const hit = document.elementFromPoint(px, py)
					if (hit && (hit === fabEl || fabEl.contains(hit))) return 'fab'
					return hit && (hit === tab || tab.contains(hit)) ? 'tab' : 'other'
				})
			}),
		}
	})
}

test(`@spec ${NAV} "Bar on a 320 px screen"`, async ({ page }) => {
	await seedSignedInFan(page, { language: 'ja' })
	await page.setViewportSize({ width: 320, height: 844 })
	await openShell(page, '/timetable')
	await expect(fab(page)).toBeVisible()
	await page.evaluate(() => document.fonts.ready)

	const check = async () => {
		await settle(page, 'action-menu, bottom-nav-bar')
		await expect
			.poll(async () => (await navAt320(page)).fontSizes)
			.toEqual(['11px', '11px', '11px', '11px'])
		const m = await navAt320(page)
		// No two neighbouring labels touch.
		for (const gap of m.gaps) expect(gap).toBeGreaterThanOrEqual(4)
		// No label touches the floating button.
		for (const d of m.toFab) expect(d).toBeGreaterThan(0)
		// A tap anywhere in a tab's 48 px target lands on that tab, never on
		// the floating button.
		expect(m.hits.every((h) => h === 'tab')).toBe(true)
	}

	// The FAB raised in its notch, then sunk into the bar under a snack.
	await check()
	await publishSnack(page, 'アーティストをフォローしました', 60_000)
	await expect(page.locator('.snack-item')).toBeVisible()
	await check()
})

for (const route of ['timetable', 'tickets'] as const) {
	test(`@spec ${NAV} "Larger text" (${route})`, async ({ page }) => {
		await seedSignedInFan(page, { language: 'ja' })
		await page.setViewportSize({ width: 360, height: 800 })
		await openShell(page, `/${route}`)
		await expect(fab(page)).toBeVisible()
		await page.addStyleTag({ content: ':root { font-size: 130% }' })
		await page.evaluate(() => document.fonts.ready)
		await settle(page, 'action-menu, bottom-nav-bar')

		// The text did grow: label-small at 130%.
		await expect
			.poll(async () => (await navAt320(page)).fontSizes)
			.toEqual(['14.3px', '14.3px', '14.3px', '14.3px'])
		const m = await navAt320(page)
		for (const gap of m.gaps) expect(gap).toBeGreaterThanOrEqual(2)
		for (const d of m.toFab) expect(d).toBeGreaterThan(0)
		// Every label is whole: inside the bar and not cut off.
		const cut = await page.locator('.nav-label').evaluateAll((labels) =>
			labels.filter((label) => {
				const r = label.getBoundingClientRect()
				const bar = (
					label.closest('.nav-bar') as HTMLElement
				).getBoundingClientRect()
				return (
					label.scrollWidth > Math.ceil(r.width) ||
					r.left < 0 ||
					r.right > window.innerWidth ||
					r.bottom > bar.bottom
				)
			}),
		)
		expect(cut).toHaveLength(0)
		await page.screenshot({ path: `test-results/nav-130-${route}.png` })
	})
}

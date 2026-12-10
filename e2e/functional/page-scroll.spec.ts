import type { Page } from '@playwright/test'
import { ROUTE_SPECS, type RouteName } from '../../src/route-specs'
import { mockIdentityProvider } from '../support/fan-auth'
import { box, openShell, seedSignedInFan, tapTab } from '../support/fan-shell'
import { expect, test } from '../support/test'

/**
 * Every page of the fan app on a screen too short for it: the fan can scroll to
 * the end of its content, whatever the page declares itself.
 */

// The first page load compiles the app on the dev server; allow for it.
test.describe.configure({ timeout: 90_000 })
test.use({ viewport: { width: 390, height: 300 }, locale: 'ja-JP' })

const APP_SHELL = '@spec components/infrastructure/fan/web/global/app-shell'
const ID = '00000000-0000-4000-8000-000000000001'

// An address per route. A new route does not compile until it has one.
const PAGES: Record<RouteName, string> = {
	welcome: '/welcome',
	about: '/about',
	'sign-in-callback': '/auth/callback',
	'passkeys-callback': '/auth/passkeys-callback',
	'sign-in-help': '/sign-in-help',
	'verify-email': '/verify-email',
	timetable: '/timetable',
	concert: `/concerts/${ID}`,
	checkout: `/concerts/${ID}/checkout`,
	'new-lottery-entry': `/concerts/${ID}/lottery-entries/new`,
	'lottery-entries': `/concerts/${ID}/lottery-entries`,
	'new-resale-entry': `/concerts/${ID}/resale-entries/new`,
	discovery: '/discovery',
	'my-artists': '/my-artists',
	consent: '/consent',
	'identity-verification-callback': '/verify/callback',
	'resale-entries': '/resale-entries',
	tickets: '/tickets',
	notifications: '/notifications',
	settings: '/settings',
	passkeys: '/settings/passkeys',
	'delete-account': '/settings/delete-account',
	plan: '/settings/plan',
	order: `/orders/${ID}`,
	'legal/terms': '/legal/terms',
	'legal/privacy': '/legal/privacy',
	'legal/licenses': '/legal/licenses',
	'legal/commercial-transactions': '/legal/commercial-transactions',
}

async function open(page: Page, name: RouteName): Promise<void> {
	// A signed-in fan is sent on from Welcome, so a guest opens it.
	if (name !== 'welcome') await seedSignedInFan(page, { language: 'ja' })
	await mockIdentityProvider(page)
	await page.goto(PAGES[name])
	await settled(page)
}

/** The page is on screen, with its data answered and its entry motion over. */
async function settled(page: Page): Promise<void> {
	await page.locator('au-viewport > *').first().waitFor({ timeout: 30_000 })
	await expect(page.locator('au-viewport [aria-busy="true"]')).toHaveCount(0, {
		timeout: 30_000,
	})
	await page.evaluate(async () => {
		await document.fonts.ready
		await Promise.all(
			document
				.getAnimations()
				.filter((a) => a.effect?.getComputedTiming().endTime !== Infinity)
				.map((a) => a.finished.catch(() => undefined)),
		)
	})
}

const scrolled = (page: Page): Promise<number> =>
	page.evaluate(() =>
		[...document.querySelectorAll('au-viewport, au-viewport *')].reduce(
			(sum, el) => sum + el.scrollTop,
			0,
		),
	)

/**
 * Scroll as a fan does, with the wheel, until nothing moves any more. A script
 * scroll would also move an `overflow: hidden` box and pass on a broken page.
 */
async function wheelToEnd(page: Page): Promise<void> {
	const area = await box(page.locator('au-viewport').first())
	await page.mouse.move(area.x + area.width / 2, area.y + area.height / 2)
	let last = -1
	let still = 0
	await expect
		.poll(
			async () => {
				const now = await scrolled(page)
				// A wheel scroll starts after the event returns, so one unmoved
				// reading is not yet the end: three in a row are.
				still = now === last ? still + 1 : 0
				last = now
				if (still >= 3) return true
				await page.mouse.wheel(0, 2000)
				return false
			},
			{ intervals: [300], timeout: 30_000 },
		)
		.toBe(true)
}

/** The page's texts and controls that lie past one edge of its area. */
const outside = (page: Page, edge: 'start' | 'end'): Promise<string[]> =>
	page.evaluate((edge) => {
		const viewport = document.querySelector('au-viewport') as HTMLElement
		const area = viewport.getBoundingClientRect()
		const end =
			area.bottom -
			Number.parseFloat(getComputedStyle(viewport).paddingBlockEnd)
		return [...viewport.querySelectorAll<HTMLElement>('*')]
			.filter(
				(el) =>
					el.matches('a[href], button, input, select, textarea') ||
					[...el.childNodes].some(
						(n) => n.nodeType === Node.TEXT_NODE && n.textContent?.trim(),
					),
			)
			.filter((el) =>
				el.checkVisibility({
					visibilityProperty: true,
					opacityProperty: true,
				}),
			)
			.filter((el) => {
				const r = el.getBoundingClientRect()
				if (r.width <= 1 || r.height <= 1) return false
				return edge === 'end' ? r.bottom > end + 1 : r.top < area.top - 1
			})
			.map(
				(el) =>
					`${el.localName}.${el.className} "${el.textContent?.trim().slice(0, 30)}"`,
			)
	}, edge)

test.describe(`${APP_SHELL} "Every page on a short screen"`, () => {
	for (const name of Object.keys(ROUTE_SPECS) as RouteName[]) {
		test(name, async ({ page }) => {
			await open(page, name)
			await wheelToEnd(page)
			expect(await outside(page, 'end')).toEqual([])
		})
	}
})

test(`${APP_SHELL} "A page taller than the screen"`, async ({ page }) => {
	await open(page, 'delete-account')
	const last = page.locator('delete-account-route .delete-account-link').last()
	await expect(last).not.toBeInViewport({ ratio: 1 })
	await wheelToEnd(page)
	await expect(last).toBeInViewport({ ratio: 1 })
})

test.describe(`${APP_SHELL} "An empty page on a short screen"`, () => {
	for (const name of ['my-artists', 'timetable'] as const) {
		test(name, async ({ page }) => {
			await open(page, name)
			const message = page.locator(`${name}-route state-placeholder`)
			await expect(message).toBeVisible()
			expect(await outside(page, 'start')).toEqual([])
			await wheelToEnd(page)
			expect(await outside(page, 'end')).toEqual([])
		})
	}
})

test(`${APP_SHELL} "The shell stays in place"`, async ({ page }) => {
	await seedSignedInFan(page, { language: 'ja' })
	await openShell(page, PAGES.plan)
	await settled(page)
	const header = page.locator('page-header')
	const bar = page.locator('bottom-nav-bar')
	const before = [await box(header), await box(bar)]

	await wheelToEnd(page)

	expect(await scrolled(page)).toBeGreaterThan(0)
	expect([await box(header), await box(bar)]).toEqual(before)
})

test(`${APP_SHELL} "A newly opened page starts at its top"`, async ({
	page,
}) => {
	await seedSignedInFan(page, { language: 'ja' })
	await openShell(page, PAGES.plan)
	await settled(page)
	await wheelToEnd(page)
	expect(await scrolled(page)).toBeGreaterThan(0)

	await tapTab(page, 'tickets')
	await expect(page.locator('tickets-route')).toBeVisible()
	await expect(page.locator('plan-route')).toHaveCount(0)

	expect(await scrolled(page)).toBe(0)
})

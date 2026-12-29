import { openShell, seedSignedInFan, tapTab } from '../support/fan-shell'
import { expect, type Page, test } from '../support/test'
import { clickCard, openTimetable } from '../support/timetable'

// The first page load compiles the app on the dev server; allow for it.
test.describe.configure({ timeout: 60_000 })
test.use({ viewport: { width: 390, height: 844 } })

const SHELL = 'components/infrastructure/fan/web/global/app-shell'

interface Recorded {
	ready: 'pending' | 'ok' | string
	finished: 'pending' | 'ok' | string
	/** The View Transition animations seen once `ready` settled. */
	animations: { pseudo: string; duration: number }[]
}

/**
 * Record every View Transition the app starts: whether its `ready` and
 * `finished` promises settle (a TimeoutError means the update callback waited
 * for a frame the browser never produced), and which pseudo-element
 * animations ran.
 */
async function recordTransitions(page: Page): Promise<void> {
	await page.addInitScript(() => {
		const log: Recorded[] = []
		;(window as unknown as { __vt: Recorded[] }).__vt = log
		const start = document.startViewTransition.bind(document)
		document.startViewTransition = ((arg: ViewTransitionUpdateCallback) => {
			const entry: Recorded = {
				ready: 'pending',
				finished: 'pending',
				animations: [],
			}
			log.push(entry)
			const transition = start(arg)
			transition.ready.then(
				() => {
					entry.ready = 'ok'
					entry.animations = document
						.getAnimations()
						.filter((a) =>
							(a.effect as KeyframeEffect | null)?.pseudoElement?.startsWith(
								'::view-transition',
							),
						)
						.map((a) => ({
							pseudo: (a.effect as KeyframeEffect).pseudoElement ?? '',
							duration: Number(a.effect?.getComputedTiming().duration ?? 0),
						}))
				},
				(e: Error) => {
					entry.ready = e.name
				},
			)
			transition.finished.then(
				() => {
					entry.finished = 'ok'
				},
				(e: Error) => {
					entry.finished = e.name
				},
			)
			return transition
		}) as typeof document.startViewTransition
	})
}

const transitions = (page: Page) =>
	page.evaluate(() => (window as unknown as { __vt: Recorded[] }).__vt)

/** Wait for the last recorded transition to finish and return it. */
async function lastFinished(page: Page): Promise<Recorded> {
	await expect
		.poll(async () => (await transitions(page)).at(-1)?.finished, {
			timeout: 10_000,
		})
		.not.toBe('pending')
	const all = await transitions(page)
	return all[all.length - 1]
}

test.describe('tab switches', () => {
	test.beforeEach(async ({ page }) => {
		await seedSignedInFan(page)
		await recordTransitions(page)
	})

	// @spec components/infrastructure/fan/web/global/page-header "The header stays while its title changes"
	test(`@spec ${SHELL} "Tab switch"`, async ({ page }) => {
		await openShell(page, '/timetable')

		// Timetable → My Artists → Discovery → Timetable: each switch is one transition
		// that settles (no TimeoutError: the update callback never waits for a
		// frame).
		const steps: [string, RegExp][] = [
			['my-artists', /\/my-artists$/],
			['discovery', /\/discovery/],
			['timetable', /\/timetable$/],
		]
		for (const [route, url] of steps) {
			const before = (await transitions(page)).length
			await tapTab(page, route)
			await expect(page).toHaveURL(url)
			const vt = await lastFinished(page)
			expect((await transitions(page)).length).toBe(before + 1)
			expect(vt.ready).toBe('ok')
			expect(vt.finished).toBe('ok')

			// The route area (root) fades out, then in, 100 ms each (200 ms in all);
			// the navigation bar and the page header do not fade.
			const root = vt.animations.filter((a) =>
				/^::view-transition-(old|new)\(root\)$/.test(a.pseudo),
			)
			expect(root.map((a) => a.pseudo).sort()).toEqual([
				'::view-transition-new(root)',
				'::view-transition-old(root)',
			])
			for (const a of root) {
				expect(a.duration).toBe(100)
			}
			const chrome = vt.animations.filter(
				(a) =>
					/\((bottom-nav|page-header)\)$/.test(a.pseudo) &&
					!a.pseudo.startsWith('::view-transition-group'),
			)
			expect(chrome).toEqual([])
		}
	})

	test(`@spec ${SHELL} "Reduced motion preference"`, async ({ page }) => {
		await page.emulateMedia({ reducedMotion: 'reduce' })
		await openShell(page, '/timetable')

		await tapTab(page, 'my-artists')
		await expect(page).toHaveURL(/\/my-artists$/)
		const vt = await lastFinished(page)
		expect(vt.finished).toBe('ok')
		// The route area still fades, 50 ms out and 50 ms in (100 ms in all), and
		// nothing else animates: no movement, no chrome.
		expect(vt.animations.map((a) => a.pseudo).sort()).toEqual([
			'::view-transition-new(root)',
			'::view-transition-old(root)',
		])
		for (const a of vt.animations) expect(a.duration).toBeLessThanOrEqual(50)
	})
})

test(`@spec ${SHELL} "Route change from inside a page"`, async ({ page }) => {
	// A route opened from inside a page fades out then in, within 500 ms. Here a
	// first-party concert on the timetable opens its concert page.
	await recordTransitions(page)
	await openTimetable(page, { firstParty: true })
	await clickCard(page.locator('[data-live-card]').first())
	await expect(page).toHaveURL(/\/concerts\/[^/?]+$/)
	await expect(page.locator('concert-route')).toBeVisible()

	const vt = await lastFinished(page)
	expect(vt.ready).toBe('ok')
	expect(vt.finished).toBe('ok')
	const root = vt.animations.filter((a) =>
		/^::view-transition-(old|new)\(root\)$/.test(a.pseudo),
	)
	expect(root.map((a) => a.pseudo).sort()).toEqual([
		'::view-transition-new(root)',
		'::view-transition-old(root)',
	])
	// Out 150 ms, then in 300 ms: 450 ms in all.
	expect(root.reduce((sum, a) => sum + a.duration, 0)).toBeLessThanOrEqual(500)
})

test('@spec components/infrastructure/fan/web/global/bottom-nav-bar "Selecting My Artists"', async ({
	page,
}) => {
	await page.addInitScript(() => {
		const hops: string[] = []
		;(window as unknown as { __hops: string[] }).__hops = hops
		document.addEventListener('animationstart', (event) => {
			if (event.animationName !== 'icon-hop') return
			const tab = (event.target as Element).closest('.nav-tab')
			hops.push(tab?.getAttribute('data-nav') ?? '')
		})
	})
	const hops = () =>
		page.evaluate(() => (window as unknown as { __hops: string[] }).__hops)
	await seedSignedInFan(page)
	await openShell(page, '/timetable')
	// The app's start selects a tab without a tap: filled, and still.
	expect(await hops()).toEqual([])

	await tapTab(page, 'my-artists')
	await expect.poll(hops).toEqual(['my-artists'])

	// Back to the tab before it: no tap, no hop.
	await page.goBack()
	await expect(page).not.toHaveURL(/my-artists/)
	expect(await hops()).toEqual(['my-artists'])
})

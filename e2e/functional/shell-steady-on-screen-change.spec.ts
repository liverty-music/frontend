import { tapTab } from '../support/fan-shell'
import { expect, type Page, test } from '../support/test'
import { openTimetable, scrollBy } from '../support/timetable'

// The first page load compiles the app on the dev server; allow for it.
test.describe.configure({ timeout: 60_000 })
test.use({
	viewport: { width: 412, height: 915 },
	deviceScaleFactor: 2.625,
	isMobile: true,
	hasTouch: true,
})

const SHELL = 'components/infrastructure/fan/web/global/app-shell'

interface Frame {
	scrollTop: number
	barTop: number
	headerTop: number
}

/**
 * Give the document the scroll range a browser tab's address bar adds during a
 * screen change (the View Transition's snapshot area is taller than the
 * viewport). Desktop Chromium has no address bar, so the range is made by an
 * absolutely positioned element taller than the viewport. With `duringChange`
 * it exists only while a View Transition runs, as on the device; without, from
 * now on.
 */
async function addScrollRange(
	page: Page,
	{ duringChange }: { duringChange: boolean },
): Promise<void> {
	await page.evaluate((during) => {
		const make = () => {
			const range = document.createElement('div')
			range.style.cssText =
				'position:absolute;inset-block-start:0;inset-inline-start:0;inline-size:1px;block-size:calc(100vh + 141px);pointer-events:none'
			document.documentElement.append(range)
			return range
		}
		if (!during) {
			make()
			return
		}
		const start = document.startViewTransition.bind(document)
		document.startViewTransition = ((arg: ViewTransitionUpdateCallback) => {
			const range = make()
			const transition = start(arg)
			const remove = () => range.remove()
			transition.finished.then(remove, remove)
			return transition
		}) as typeof document.startViewTransition
	}, duringChange)
}

/** Read the document's scroll and the shell's two edges on every frame. */
async function startSampling(page: Page): Promise<void> {
	await page.evaluate(() => {
		const frames: Frame[] = []
		const w = window as unknown as { __frames: Frame[]; __stop: () => void }
		w.__frames = frames
		let running = true
		w.__stop = () => {
			running = false
		}
		const top = (sel: string) =>
			document.querySelector(sel)?.getBoundingClientRect().top ?? Number.NaN
		const read = () => {
			frames.push({
				scrollTop: document.documentElement.scrollTop,
				barTop: top('bottom-nav-bar nav'),
				headerTop: top('page-header'),
			})
			if (running) requestAnimationFrame(read)
		}
		read()
	})
}

async function stopSampling(page: Page): Promise<Frame[]> {
	return page.evaluate(() => {
		const w = window as unknown as { __frames: Frame[]; __stop: () => void }
		w.__stop()
		return w.__frames
	})
}

function expectSteady(
	frames: Frame[],
	rest: Frame,
	{ documentStays }: { documentStays: boolean },
): void {
	expect(frames.length).toBeGreaterThan(1)
	if (documentStays)
		expect(
			frames.filter((f) => f.scrollTop !== 0),
			'frames with a document scroll above 0',
		).toEqual([])
	expect(
		frames.filter((f) => Math.abs(f.barTop - rest.barTop) > 0.5),
		`bar top per frame (rest ${rest.barTop})`,
	).toEqual([])
	expect(
		frames.filter((f) => Math.abs(f.headerTop - rest.headerTop) > 0.5),
		`header top per frame (rest ${rest.headerTop})`,
	).toEqual([])
}

const rest = (page: Page): Promise<Frame> =>
	page.evaluate(() => ({
		scrollTop: document.documentElement.scrollTop,
		barTop:
			document.querySelector('bottom-nav-bar nav')?.getBoundingClientRect()
				.top ?? Number.NaN,
		headerTop:
			document.querySelector('page-header')?.getBoundingClientRect().top ??
			Number.NaN,
	}))

test.describe('the shell during a screen change', () => {
	test(`@spec ${SHELL} "A screen change in a browser tab does not move the shell"`, async ({
		page,
	}) => {
		await openTimetable(page)
		await scrollBy(page, 900)
		await tapTab(page, 'my-artists')
		await expect(page).toHaveURL(/\/my-artists$/)
		await page.locator('page-header').waitFor()
		const at = await rest(page)

		await addScrollRange(page, { duringChange: true })
		await startSampling(page)
		// A script's click: Playwright's own click may scroll the document.
		await page
			.locator('.nav-tab[data-nav="timetable"]')
			.evaluate((tab) => (tab as HTMLElement).click())
		await expect(page).toHaveURL(/\/timetable$/)
		await page.locator('[data-live-card]').first().waitFor()
		// Let the transition and the restore finish, then read what was sampled.
		await page.waitForFunction(
			() =>
				!document
					.getAnimations()
					.some(
						(a) => a.effect instanceof KeyframeEffect && a.effect.pseudoElement,
					),
		)
		expectSteady(await stopSampling(page), at, { documentStays: true })
	})

	test(`@spec ${SHELL} "A script scrolling the document does not move the shell"`, async ({
		page,
	}) => {
		await openTimetable(page)
		await addScrollRange(page, { duringChange: false })
		const at = await rest(page)
		await startSampling(page)
		await page.evaluate(() => window.scrollTo(0, 100))
		await page.evaluate(
			() => new Promise((r) => requestAnimationFrame(() => r(null))),
		)
		// The document does scroll here (the range is real); the shell must not follow.
		expectSteady(await stopSampling(page), at, { documentStays: false })
	})
})

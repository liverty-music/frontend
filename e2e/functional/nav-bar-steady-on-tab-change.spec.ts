import { openShell, seedSignedInFan, tapTab } from '../support/fan-shell'
import { expect, type Page, test } from '../support/test'

// The first page load compiles the app on the dev server; allow for it.
test.describe.configure({ timeout: 60_000 })
test.use({
	viewport: { width: 412, height: 915 },
	deviceScaleFactor: 2.625,
	isMobile: true,
	hasTouch: true,
})

const SHELL = 'components/infrastructure/fan/web/global/app-shell'

/** One frame of a tab change: what the fan sees of the navigation bar. */
interface BarFrame {
	/** Frames since the transition started. */
	frame: number
	/**
	 * The top edge of the bar's snapshot group while a View Transition runs
	 * (`::view-transition-group(bottom-nav)`: its transform's y), else of the
	 * bar itself.
	 */
	top: number
	/** Where the top edge was read from. */
	source: 'group' | 'bar'
}

/**
 * From the moment a View Transition starts until it has finished, read the
 * bar's top edge on every frame. While the transition runs the page shows the
 * snapshot, so the group's box is what moves; the live bar is read after it.
 */
async function sampleBarTop(page: Page): Promise<void> {
	await page.addInitScript(() => {
		const frames: BarFrame[] = []
		;(window as unknown as { __bar: BarFrame[] }).__bar = frames
		const start = document.startViewTransition.bind(document)
		document.startViewTransition = ((arg: ViewTransitionUpdateCallback) => {
			const transition = start(arg)
			let running = true
			let n = 0
			const end = () => {
				running = false
				;(window as unknown as { __barDone: boolean }).__barDone = true
			}
			transition.finished.then(end, end)
			const read = () => {
				const group = getComputedStyle(
					document.documentElement,
					'::view-transition-group(bottom-nav)',
				)
				const bar = document
					.querySelector('bottom-nav-bar nav')
					?.getBoundingClientRect()
				const ty = new DOMMatrixReadOnly(group.transform).m42
				const top =
					group.transform && group.transform !== 'none'
						? ty
						: (bar?.top ?? Number.NaN)
				frames.push({
					frame: n++,
					top,
					source: group.transform !== 'none' ? 'group' : 'bar',
				})
				if (running) requestAnimationFrame(read)
			}
			requestAnimationFrame(read)
			return transition
		}) as typeof document.startViewTransition
	})
}

const barFrames = (page: Page) =>
	page.evaluate(() => (window as unknown as { __bar: BarFrame[] }).__bar)

test.describe('the navigation bar on a tab change', () => {
	// The fan's offers differ by screen (the install card, the sign-up card), so
	// the change is sampled with and without an offer to show.
	for (const offer of [false, true]) {
		for (const from of ['my-artists', 'discovery', 'tickets']) {
			test(`@spec ${SHELL} "Into the Timetable from another tab" from ${from}${offer ? ' with the install offer' : ''}`, async ({
				page,
			}) => {
				await seedSignedInFan(page, { installOffer: offer })
				await sampleBarTop(page)
				await openShell(page, `/${from}`)
				const resting = await page
					.locator('bottom-nav-bar nav')
					.evaluate((el) => el.getBoundingClientRect().top)

				await tapTab(page, 'timetable')
				await expect(page).toHaveURL(/\/timetable$/)
				// The transition has finished: its last frame has been read.
				await page.waitForFunction(
					() => (window as unknown as { __barDone?: boolean }).__barDone,
					null,
					{ timeout: 10_000 },
				)

				// Every frame of the change keeps the bar's top edge where it rests.
				const frames = await barFrames(page)
				console.log(
					`FRAMES ${JSON.stringify(frames.map((f) => [f.source, Math.round(f.top * 10) / 10]))} rest ${resting}`,
				)
				const tops = frames.map((f) => Math.round(f.top * 10) / 10)
				expect(
					tops.filter((t) => Math.abs(t - resting) > 0.5),
					`bar top edge per frame (rest ${resting}): ${tops.join(', ')}`,
				).toEqual([])
			})
		}
	}
})

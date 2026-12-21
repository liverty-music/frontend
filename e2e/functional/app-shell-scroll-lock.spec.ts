import { concertWire } from '../support/concert-wire'
import { fakeId } from '../support/fake-id'
import { expect, type Page, test } from '../support/test'

/**
 * CI layout-regression guard for the fix-pwa-app-shell-scroll-lock change.
 *
 * The original bug: in the installed (standalone) PWA, a pull-to-refresh /
 * overscroll gesture scrolled the whole document. `reset.css` set
 * `body { min-block-size: 100dvh }` with no root `overflow`/`overscroll-behavior`,
 * so any transient where the dynamic viewport resolved larger than the visible
 * area left `body` with a few pixels of scroll range. The document became a
 * scroll source: the bottom nav dropped off-screen, and scrolling to the bottom
 * pushed the header ("Timetable" title row) off the top — nav and header became
 * mutually exclusive on screen.
 *
 * The fix makes the document root a non-scrolling frame
 * (`html, body { block-size: 100%; overflow: hidden; overscroll-behavior: none }`,
 * `body { min-block-size: 100dvh }` removed) and confines scrolling to the single
 * inner `.concert-scroll` container (`overscroll-behavior: contain`). The
 * `app-shell` 100dvh grid stays the height owner.
 *
 * Playwright cannot fire a real native pull-to-refresh gesture, so this guard
 * asserts the CSS mechanism that neutralizes it: the root elements are locked
 * (computed `overflow: hidden` + `overscroll-behavior: none`), the document does
 * not scroll even when scripted to, and the shell chrome (bottom nav + header)
 * stays pinned. Runs in the `functional` CI project (no auth — AuthHook gives
 * guests free roam); RPC is mocked so the assertion never needs a live backend.
 */

// A short viewport so the concert list overflows and the inner scroll container
// is actually engaged — the regressed layout only shifted once `body` had room
// to scroll.
test.use({ viewport: { width: 390, height: 600 } })

/** A ConcertService/ListByArtists payload with many concerts across several
 *  dates, so the inner `.concert-scroll` list overflows the short viewport. */
function proximityPayload() {
	const base = new Date()
	const groups = Array.from({ length: 8 }, (_, dayOffset) => {
		const date = new Date(base)
		date.setDate(base.getDate() + dayOffset + 1)
		const localDate = {
			value: {
				year: date.getFullYear(),
				month: date.getMonth() + 1,
				day: date.getDate(),
			},
		}
		const home = Array.from({ length: 3 }, (_, i) => ({
			id: { value: fakeId(`c-${dayOffset}-${i}`) },
			performers: [
				{
					id: { value: '00000000-0000-4000-8000-a00000000001' },
					name: { value: 'YOASOBI' },
					mbid: { value: '' },
				},
			],
			series: {
				id: { value: fakeId(`s-${dayOffset}-${i}`) },
				title: { value: 'Zepp DiverCity Live' },
			},
			localDate,
			venue: {
				name: { value: 'Zepp DiverCity' },
				adminArea: { value: 'JP-13' },
			},
			sourceUrl: { value: 'https://example.com' },
		}))
		return { date: localDate, home, nearby: [], away: [] }
	})
	return { groups }
}

async function mockRpcRoutes(page: Page): Promise<void> {
	await page.route('**/liverty_music.rpc.**', (route) => {
		const url = route.request().url()
		if (url.includes('ListByArtists')) {
			return route.fulfill({
				status: 200,
				contentType: 'application/json',
				body: JSON.stringify(concertWire(proximityPayload())),
			})
		}
		return route.fulfill({
			status: 200,
			contentType: 'application/json',
			body: JSON.stringify({}),
		})
	})
}

const APP_SHELL = 'components/infrastructure/fan/web/global/app-shell'

/** A guest timetable with the overflowing timetable from `proximityPayload`. */
async function openTimetable(page: Page): Promise<void> {
	await mockRpcRoutes(page)

	// Seed a guest with a home region so the timetable renders unblurred and
	// the home selector does not open over the layout under test.
	await page.addInitScript(() => {
		localStorage.setItem('onboardingComplete', 'false')
		localStorage.setItem('onboarding.celebrationShown', '1')
		localStorage.setItem('guest.home', 'JP-13')
		localStorage.setItem(
			'guest.followedArtists',
			JSON.stringify([
				{
					artist: {
						id: '00000000-0000-4000-8000-a00000000001',
						name: 'YOASOBI',
						mbid: '00000000-0000-4000-8000-b00000000001',
					},
					home: 'JP-13',
				},
			]),
		)
	})

	await page.goto('/timetable')
	await expect(page.locator('timetable-grid')).toBeVisible({ timeout: 10_000 })
	await expect(page.locator('[data-testid="concert-scroll"]')).toBeVisible({
		timeout: 10_000,
	})
	await expect(
		page.locator('[data-testid="concert-scroll"] [data-live-card]').first(),
	).toBeVisible({ timeout: 10_000 })
}

test.describe('App shell scroll lock (guest)', () => {
	// The three scenarios of the requirement "Document root is a non-scrolling
	// frame" that concern the root and the inner scroll container, one test each.
	test(`@spec ${APP_SHELL} "Root elements do not scroll"`, async ({ page }) => {
		await openTimetable(page)

		const root = await page.evaluate(() => {
			const read = (el: Element) => {
				const s = getComputedStyle(el)
				return { overflowY: s.overflowY, minBlockSize: s.minBlockSize }
			}
			const shell = document.querySelector('app-shell')
			return {
				html: read(document.documentElement),
				body: read(document.body),
				// `block-size: 100%` on both: a definite height equal to the viewport's.
				htmlHeight: document.documentElement.getBoundingClientRect().height,
				bodyHeight: document.body.getBoundingClientRect().height,
				shellHeight: shell?.getBoundingClientRect().height ?? null,
				viewportHeight: window.innerHeight,
				// 0 when the root is not taller than the viewport, so it is no scroll source.
				range:
					document.documentElement.scrollHeight -
					document.documentElement.clientHeight,
			}
		})
		expect(root.html.overflowY).toBe('hidden')
		expect(root.body.overflowY).toBe('hidden')
		// `body` has no `min-block-size: 100dvh` (a computed `0px` or `auto`).
		expect(['0px', 'auto']).toContain(root.body.minBlockSize)
		expect(root.htmlHeight).toBe(root.viewportHeight)
		expect(root.bodyHeight).toBe(root.viewportHeight)
		// The shell grid is the one owner of the height: as tall as the viewport.
		expect(root.shellHeight).toBe(root.viewportHeight)
		expect(root.range).toBe(0)
	})

	test(`@spec ${APP_SHELL} "Overscroll gesture does not chain to the document"`, async ({
		page,
	}) => {
		await openTimetable(page)

		// Playwright cannot fire a native pull-to-refresh, so this asserts the
		// mechanism that neutralizes it: no overscroll behavior on the root, a
		// document that does not scroll even when scripted to, and the chrome
		// pinned.
		const overscroll = await page.evaluate(() => ({
			html: getComputedStyle(document.documentElement).overscrollBehaviorY,
			body: getComputedStyle(document.body).overscrollBehaviorY,
		}))
		expect(overscroll.html).toBe('none')
		expect(overscroll.body).toBe('none')

		const header = page.locator('page-header header').first()
		const nav = page.locator('bottom-nav-bar').first()
		await expect(header).toBeVisible()
		await expect(nav).toBeVisible()
		const headerBefore = await header.boundingBox()
		const navBefore = await nav.boundingBox()
		expect(headerBefore).not.toBeNull()
		expect(navBefore).not.toBeNull()
		if (!headerBefore || !navBefore) return

		const scrollTop = await page.evaluate(() => {
			window.scrollTo(0, 1000)
			return document.scrollingElement?.scrollTop ?? window.scrollY
		})
		expect(scrollTop).toBe(0)

		// Header at the top edge and nav at the bottom edge, both still visible.
		const headerAfter = await header.boundingBox()
		const navAfter = await nav.boundingBox()
		expect(headerAfter).not.toBeNull()
		expect(navAfter).not.toBeNull()
		if (!headerAfter || !navAfter) return
		expect(headerAfter.y).toBeCloseTo(headerBefore.y, 0)
		expect(navAfter.y).toBeCloseTo(navBefore.y, 0)
		expect(headerAfter.y).toBeLessThanOrEqual(1)
		const viewport = page.viewportSize()
		if (viewport) {
			expect(navAfter.y + navAfter.height).toBeGreaterThanOrEqual(
				viewport.height - 1,
			)
		}
	})

	test(`@spec ${APP_SHELL} "Inner scroll container contains its overscroll"`, async ({
		page,
	}) => {
		await openTimetable(page)

		const scroller = page.locator('[data-testid="concert-scroll"]')
		await scroller.evaluate((el) =>
			el.scrollTo({ top: el.scrollHeight, behavior: 'instant' }),
		)
		// A wheel past the bottom boundary, the way a gesture overscrolls.
		const box = await scroller.boundingBox()
		if (!box) throw new Error('the list has no box')
		await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
		await page.mouse.wheel(0, 400)
		const contained = await scroller.evaluate((el) => ({
			overscroll: getComputedStyle(el).overscrollBehaviorY,
			atBottom: el.scrollTop + el.clientHeight >= el.scrollHeight - 1,
			documentScrollTop: document.scrollingElement?.scrollTop ?? window.scrollY,
		}))
		expect(contained.atBottom).toBe(true)
		expect(contained.overscroll).toBe('contain')
		expect(contained.documentScrollTop).toBe(0)
	})

	// The 8 dates × 3 concerts of `proximityPayload` overflow the 600px viewport.
	test(`@spec ${APP_SHELL} "Bottom nav stays at viewport bottom"`, async ({
		page,
	}) => {
		await openTimetable(page)
		const viewport = page.viewportSize()
		expect(viewport).not.toBeNull()
		if (!viewport) return
		const nav = page.locator('bottom-nav-bar').first()

		const navIsPinned = async () => {
			await expect(nav).toBeVisible()
			const box = await nav.boundingBox()
			expect(box).not.toBeNull()
			if (!box) return
			expect(box.y + box.height).toBeGreaterThanOrEqual(viewport.height - 1)
			expect(box.y + box.height).toBeLessThanOrEqual(viewport.height + 1)
		}

		await navIsPinned()

		// The route is held to the viewport's height: it fills the routing
		// viewport and no element between the viewport and the scroll container
		// is taller than the viewport, however long the list is.
		const chain = await page.evaluate(() => {
			const viewportEl = document.querySelector('au-viewport') as HTMLElement
			const scroll = document.querySelector(
				'[data-testid="concert-scroll"]',
			) as HTMLElement
			const route = document.querySelector('timetable-route') as HTMLElement
			const tallerThanViewport: string[] = []
			for (
				let el = scroll.parentElement;
				el && el !== viewportEl;
				el = el.parentElement
			) {
				if (
					el.getBoundingClientRect().height >
					viewportEl.getBoundingClientRect().height + 1
				) {
					tallerThanViewport.push(el.tagName.toLowerCase())
				}
			}
			return {
				routeDisplay: getComputedStyle(route).display,
				routeHeight: route.getBoundingClientRect().height,
				viewportHeight: viewportEl.getBoundingClientRect().height,
				scrollOverflow: getComputedStyle(scroll).overflowY,
				tallerThanViewport,
			}
		})
		expect(chain.routeDisplay).toBe('grid')
		expect(chain.routeHeight).toBeLessThanOrEqual(chain.viewportHeight + 1)
		expect(chain.scrollOverflow).toBe('auto')
		expect(chain.tallerThanViewport).toEqual([])

		// Scrolled to the end of the list, the nav has not moved.
		await page.evaluate(() => {
			const scroll = document.querySelector(
				'[data-testid="concert-scroll"]',
			) as HTMLElement
			scroll.scrollTo({ top: scroll.scrollHeight, behavior: 'instant' })
		})
		await navIsPinned()
	})

	test(`@spec ${APP_SHELL} "Stage header stays fixed above scrollable content"`, async ({
		page,
	}) => {
		await openTimetable(page)
		const header = page.locator('timetable-grid .stage-header')
		await expect(header).toBeVisible()
		await expect(header).toContainText(/home/i)
		await expect(header).toContainText(/near/i)
		await expect(header).toContainText(/away/i)

		// The cards deal in with a transform; measure the first row once its
		// deal-in has settled (rows outside the view wait for theirs).
		await page.evaluate(() =>
			Promise.all(
				document
					.querySelector('timetable-grid .date-group:not(.date-group-skeleton)')
					?.getAnimations({ subtree: true })
					.filter((a) => (a as CSSAnimation).animationName === 'deal-in')
					.map((a) => a.finished) ?? [],
			),
		)

		const layout = await page.evaluate(() => {
			const highway = document.querySelector('timetable-grid') as HTMLElement
			const head = highway.querySelector('.stage-header') as HTMLElement
			const scroll = highway.querySelector(
				'[data-testid="concert-scroll"]',
			) as HTMLElement
			const lanes = scroll.querySelector(
				'.date-group:not(.date-group-skeleton) .lane-grid',
			) as HTMLElement
			// The left and right edge of each column, rounded to the pixel.
			const edges = (cells: Element[]) =>
				cells.map((c) => {
					const r = c.getBoundingClientRect()
					return [Math.round(r.left), Math.round(r.right)]
				})
			return {
				tag: head.tagName.toLowerCase(),
				insideScroll: scroll.contains(head),
				highwayAreas: getComputedStyle(highway).gridTemplateAreas,
				stageEdges: edges([...head.querySelectorAll('[data-stage]')]),
				laneEdges: edges([...lanes.querySelectorAll(':scope > .lane')]),
				headerSpan: [
					getComputedStyle(head).gridColumnStart,
					getComputedStyle(head).gridColumnEnd,
				],
			}
		})
		expect(layout.tag).toBe('header')
		expect(layout.insideScroll).toBe(false)
		expect(layout.highwayAreas).toBe(
			'"stage-home stage-near stage-away" "lane-home lane-near lane-away"',
		)
		expect(layout.headerSpan).toEqual(['stage-home', 'stage-away'])
		// The three stage columns line up with the three lanes of every date
		// group: one 3-column layout carried from the highway grid down.
		expect(layout.stageEdges).toHaveLength(3)
		expect(layout.laneEdges).toEqual(layout.stageEdges)

		const before = await header.boundingBox()
		await page.evaluate(() => {
			const scroll = document.querySelector(
				'[data-testid="concert-scroll"]',
			) as HTMLElement
			scroll.scrollTo({ top: scroll.scrollHeight, behavior: 'instant' })
		})
		const after = await header.boundingBox()
		const scrollBox = await page
			.locator('[data-testid="concert-scroll"]')
			.boundingBox()
		expect(before).not.toBeNull()
		expect(after).not.toBeNull()
		expect(scrollBox).not.toBeNull()
		if (!before || !after || !scrollBox) return
		// The header did not move, and the scrolled content stays below it.
		expect(after.y).toBeCloseTo(before.y, 0)
		expect(after.y + after.height).toBeLessThanOrEqual(scrollBox.y + 1)
	})

	test(`@spec ${APP_SHELL} "Scroll container is properly constrained"`, async ({
		page,
	}) => {
		await openTimetable(page)
		const result = await page.evaluate(() => {
			const scroll = document.querySelector(
				'[data-testid="concert-scroll"]',
			) as HTMLElement
			// Every ancestor up to the document root that could scroll.
			const otherScrollers: string[] = []
			for (let el = scroll.parentElement; el; el = el.parentElement) {
				const { overflowY } = getComputedStyle(el)
				const scrolls =
					el.scrollHeight > el.clientHeight + 1 &&
					(overflowY === 'auto' || overflowY === 'scroll')
				if (scrolls) otherScrollers.push(el.tagName.toLowerCase())
			}
			return {
				overflows: scroll.scrollHeight > scroll.clientHeight,
				overscroll: getComputedStyle(scroll).overscrollBehaviorY,
				otherScrollers,
				documentScrolls:
					(document.scrollingElement?.scrollHeight ?? 0) >
					(document.scrollingElement?.clientHeight ?? 0) + 1,
			}
		})
		expect(result.overflows).toBe(true)
		expect(result.otherScrollers).toEqual([])
		expect(result.documentScrolls).toBe(false)
		expect(result.overscroll).toBe('contain')
	})
})

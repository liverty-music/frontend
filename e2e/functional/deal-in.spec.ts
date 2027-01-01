import { expect, type Page, test } from '../support/test'
import { nextPaint, openTimetable, scrollBy } from '../support/timetable'

/**
 * The deal-in of the timetable's concert cards on the timetable, in a browser
 * without scroll-triggered animations (Safari), where the same motion is tied
 * to the scroll. Playwright's WebKit has them before Safari does, so the tests
 * serve the stylesheets with a gate no browser passes. The scroll-triggered
 * deal-in is checked by the `DealInWhenRowsArrive` story of `timetable-grid`.
 */

const HIGHWAY = 'components/infrastructure/fan/web/global/timetable-grid'

// The first page load compiles the app on the dev server; allow for it.
test.describe.configure({ timeout: 60_000 })
test.use({ viewport: { width: 390, height: 800 } })

const GATE = /(@supports\s+(?:not\s+)?\()timeline-trigger(?=:)/g

/** Makes the page take its stylesheets' way without scroll triggers. */
async function withoutScrollTriggers(page: Page): Promise<() => number> {
	let gates = 0
	await page.route(/\.css(\?|$)/, async (route) => {
		const response = await route.fetch()
		const body = (await response.text()).replace(GATE, (_, start) => {
			gates++
			return `${start}no-timeline-trigger`
		})
		await route.fulfill({ response, body })
	})
	return () => gates
}

/**
 * The deal-in animations of the first row wholly inside the timetable's
 * scroll area, one entry per concert card, and that row's date.
 */
function rowInView(page: Page) {
	return page.evaluate(() => {
		const scroll = document.querySelector(
			'timetable-grid .concert-scroll',
		) as HTMLElement
		const box = scroll.getBoundingClientRect()
		const row = [
			...scroll.querySelectorAll<HTMLElement>('.date-group[data-date-key]'),
		].find((g) => {
			const r = g.getBoundingClientRect()
			return r.top >= box.top && r.bottom <= box.bottom
		})
		if (!row) return null
		const all = row
			.getAnimations({ subtree: true })
			.filter((a) => (a as CSSAnimation).animationName === 'deal-in')
		const others = all.filter(
			(a) =>
				(a.effect as KeyframeEffect).target?.localName !== 'concert-card' ||
				(a.effect as KeyframeEffect).pseudoElement !== null,
		).length
		const cards = [...row.querySelectorAll<HTMLElement>('.lane')].flatMap(
			(lane, laneAt) =>
				[...lane.querySelectorAll<HTMLElement>('concert-card')].map(
					(card, index) => {
						const mine = all.filter(
							(a) => (a.effect as KeyframeEffect).target === card,
						)
						const a = mine[0]
						return {
							lane: laneAt,
							index,
							count: mine.length,
							delay: Math.round(Number(a?.effect?.getTiming().delay ?? 0)),
							duration: Number(a?.effect?.getComputedTiming().duration ?? 0),
							currentTime: Number(a?.currentTime ?? 0),
							playState: a?.playState ?? 'none',
							others,
						}
					},
				),
		)
		return { key: row.dataset.dateKey ?? '', cards }
	})
}

test.describe('deal-in, scroll-linked (no scroll triggers)', () => {
	test(
		`@spec ${HIGHWAY} "Leaving through the top without entry-triggered animations"`,
		{
			tag: '@webkit',
		},
		async ({ page }) => {
			const gates = await withoutScrollTriggers(page)
			await openTimetable(page)
			expect(gates()).toBeGreaterThan(0)
			await scrollBy(page, 600)
			const row = await rowInView(page)
			if (!row) throw new Error('no row in view')

			/**
			 * The row's first card: its opacity, and its top and height relative to
			 * the list. The deal-out follows the card's own view progress
			 * (lane-grid.css), so the scroll is measured on the card, not on the
			 * row: the first row of a month also holds the month heading above it.
			 */
			const state = () =>
				page.evaluate((key) => {
					const scroll = document.querySelector(
						'timetable-grid .concert-scroll',
					) as HTMLElement
					const g = [
						...scroll.querySelectorAll<HTMLElement>('.date-group'),
					].find((n) => n.dataset.dateKey === key) as HTMLElement
					const card = g.querySelector('concert-card') as HTMLElement
					const box = card.getBoundingClientRect()
					return {
						opacity: Number(getComputedStyle(card).opacity),
						top: box.top - scroll.getBoundingClientRect().top,
						height: box.height,
					}
				}, row.key)

			// In view, it is dealt in.
			expect((await state()).opacity).toBe(1)

			// Down until well over 40% of it has left through the top: it deals out.
			const { top, height } = await state()
			await scrollBy(page, top + height * 0.8)
			await expect.poll(async () => (await state()).opacity).toBeLessThan(1)

			// Back up until it is in view again: dealt in from the top.
			await scrollBy(page, -(height * 0.8 + 40))
			await expect.poll(async () => (await state()).opacity).toBe(1)
		},
	)

	test(
		`@spec ${HIGHWAY} "The deal-in pace follows the scroll"`,
		{
			tag: '@webkit',
		},
		async ({ page }) => {
			const gates = await withoutScrollTriggers(page)
			await openTimetable(page)
			expect(gates()).toBeGreaterThan(0)

			// Down until the next row below is entering: a fifth of its first card's
			// place is above the bottom edge. The place is measured in the lane,
			// which does not move; its card does. A quest ticket can make the lane taller.
			const entering = await page.evaluate(() => {
				const scroll = document.querySelector(
					'timetable-grid .concert-scroll',
				) as HTMLElement
				const bottom = scroll.getBoundingClientRect().bottom
				for (const g of scroll.querySelectorAll<HTMLElement>(
					'.date-group[data-date-key]',
				)) {
					const card = g.querySelector<HTMLElement>('concert-card')
					const lane = card?.parentElement?.getBoundingClientRect()
					if (card && lane && lane.top >= bottom) {
						return {
							key: g.dataset.dateKey ?? '',
							by: lane.top + card.offsetTop + card.offsetHeight * 0.2 - bottom,
						}
					}
				}
				throw new Error('no row below the view')
			})
			await scrollBy(page, entering.by)

			const pose = () =>
				page.evaluate((key) => {
					const card = document.querySelector(
						`timetable-grid .date-group[data-date-key="${key}"] concert-card`,
					) as HTMLElement
					const { transform, opacity } = getComputedStyle(card)
					return { transform, opacity: Number(opacity) }
				}, entering.key)

			// Part way in.
			const stopped = await pose()
			expect(stopped.transform).not.toBe('none')
			expect(stopped.opacity).toBeGreaterThan(0)
			expect(stopped.opacity).toBeLessThan(1)

			// The scroll has stopped, and so has the card: none of its motion runs
			// on the clock, so frames go by and it stays where it is.
			const onClock = await page.evaluate(
				(key) =>
					document
						.querySelector(
							`timetable-grid .date-group[data-date-key="${key}"] concert-card`,
						)
						?.getAnimations()
						.filter((a) => a.timeline instanceof DocumentTimeline).length,
				entering.key,
			)
			expect(onClock).toBe(0)
			await nextPaint(page)
			await nextPaint(page)
			expect(await pose()).toEqual(stopped)

			// It goes on when the fan scrolls on.
			await scrollBy(page, 12)
			const further = await pose()
			expect(further.transform).not.toBe(stopped.transform)
			expect(further.opacity).toBeGreaterThan(stopped.opacity)
		},
	)
})

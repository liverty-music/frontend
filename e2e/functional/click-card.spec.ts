import { expect, test } from '../support/test'
import { clickCard, nextPaint, openTimetable } from '../support/timetable'

/**
 * The e2e helper `clickCard` on a card whose deal-in has not started: its date
 * row is not far enough into view to fire the row's trigger, so waiting for the
 * animation alone would never end. The helper has to scroll the card in first.
 */

test.use({ viewport: { width: 390, height: 800 } })

test('clickCard opens the sheet of a card whose row has not dealt in', async ({
	page,
}) => {
	await openTimetable(page)

	// Bring a row from below the view up until 35% of it shows: its card is
	// partly visible, but the row's deal-in trigger (40%) has not fired.
	// The first row of a month is passed over: its month heading fills the 35%.
	const dateKey = await page.evaluate(() => {
		const scroll = document.querySelector(
			'timetable-grid .concert-scroll',
		) as HTMLElement
		const view = scroll.getBoundingClientRect()
		const row = [
			...scroll.querySelectorAll<HTMLElement>('.date-group[data-date-key]'),
		].find(
			(g) =>
				g.getBoundingClientRect().top > view.bottom &&
				!g.querySelector('.month-separator'),
		) as HTMLElement
		const box = row.getBoundingClientRect()
		scroll.scrollBy({
			top: box.top + box.height * 0.35 - view.bottom,
			behavior: 'instant',
		})
		return row.dataset.dateKey as string
	})
	await nextPaint(page)

	const card = page.locator(
		`timetable-grid .date-group[data-date-key="${dateKey}"] [data-live-card]`,
	)
	await expect(card).toBeInViewport()
	expect(
		await card.evaluate((el) =>
			el
				.closest('concert-card')
				?.getAnimations()
				.map((a) => a.playState),
		),
	).toEqual(['paused'])

	await clickCard(card)

	await expect(
		page
			.locator('concert-sheet dialog[open], concert-sheet :popover-open')
			.first(),
	).toBeVisible()
})

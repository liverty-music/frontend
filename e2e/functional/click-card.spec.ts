import { expect, test } from '../support/test'
import { clickCard, openTimetable } from '../support/timetable'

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

	// A row below the view: its deal-in trigger (40% of the row in view) has
	// not fired. A row brought partly into view is no good: the date header
	// above its lanes takes about 40% of a one-card row (more under a month
	// header, and it follows the fonts), so its card would show only once the
	// trigger has fired, or just before it.
	const dateKey = await page.evaluate(() => {
		const scroll = document.querySelector(
			'timetable-grid .concert-scroll',
		) as HTMLElement
		const view = scroll.getBoundingClientRect()
		const row = [
			...scroll.querySelectorAll<HTMLElement>('.date-group[data-date-key]'),
		].find((g) => g.getBoundingClientRect().top > view.bottom) as HTMLElement
		return row.dataset.dateKey as string
	})

	const card = page.locator(
		`timetable-grid .date-group[data-date-key="${dateKey}"] [data-live-card]`,
	)
	await expect(card).not.toBeInViewport()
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

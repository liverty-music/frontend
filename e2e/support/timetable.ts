import { expect, type Locator, type Page } from '@playwright/test'

import { concertWire } from './concert-wire'
import { fakeId } from './fake-id'

/**
 * The timetable on a mocked backend, for specs about how it moves:
 * a guest following one artist, with a concert every other day for 100 days
 * (four months of dates), each in the HOME lane.
 */

const ARTIST = '00000000-0000-4000-8000-a00000000001'

export function localDate(offset: number) {
	const d = new Date()
	d.setDate(d.getDate() + offset)
	return {
		value: { year: d.getFullYear(), month: d.getMonth() + 1, day: d.getDate() },
	}
}

export const dateKey = (offset: number) => {
	const { year, month, day } = localDate(offset).value
	return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

/** A concert every other day for 100 days: four months of dates. */
export const OFFSETS = Array.from({ length: 50 }, (_, i) => 1 + i * 2)

/** The groups; with `firstParty`, every concert's Series has an Organizer. */
function groups(firstParty = false) {
	return OFFSETS.map((day) => ({
		date: localDate(day),
		home: [
			{
				id: { value: fakeId(`h-${day}`) },
				performers: [
					{
						id: { value: ARTIST },
						name: { value: 'ARTIST' },
						mbid: { value: '' },
					},
				],
				series: {
					id: { value: fakeId(`s-${day}`) },
					title: { value: 'Live' },
					...(firstParty
						? { organizerId: { value: fakeId('organizer') } }
						: {}),
				},
				localDate: localDate(day),
				venue: { name: { value: 'Zepp' }, adminArea: { value: 'JP-13' } },
				sourceUrl: { value: 'https://example.com' },
			},
		],
		nearby: [],
		away: [],
	}))
}

export async function openTimetable(
	page: Page,
	{ firstParty = false }: { firstParty?: boolean } = {},
): Promise<void> {
	await page.addInitScript((artist) => {
		localStorage.setItem('onboardingComplete', 'true')
		localStorage.setItem('onboarding.celebrationShown', '1')
		localStorage.setItem('guest.home', 'JP-13')
		localStorage.setItem(
			'guest.followedArtists',
			JSON.stringify([
				{ artist: { id: artist, name: 'ARTIST', mbid: '' }, hype: 'home' },
			]),
		)
	}, ARTIST)
	const body = JSON.stringify(concertWire({ groups: groups(firstParty) }))
	await page.route('**/liverty_music.rpc.**', (route) => {
		const url = route.request().url()
		const listed =
			url.includes('ListByArtists') || url.includes('ListByLocation')
		return route.fulfill({
			status: 200,
			contentType: 'application/json',
			body: listed ? body : '{}',
		})
	})
	await page.goto('/timetable')
	await page.locator('[data-live-card]').first().waitFor({ timeout: 15_000 })
	await nextPaint(page)
}

/**
 * Waits for what was just measured to have been painted: two frames, so the
 * observers (intersection, resize) have reported after layout. For anything
 * that has an event or a state to wait on, use that instead (`scrollend`,
 * `expect.poll`, a web-first assertion); this is the one place frames are
 * counted.
 */
export function nextPaint(page: Page): Promise<void> {
	return page.evaluate(
		() =>
			new Promise<void>((resolve) =>
				requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
			),
	)
}

/**
 * Scroll the timetable as a finger does (no smooth scrolling) and wait for the
 * browser's `scrollend`. A scroll that moves nothing sends none, so it returns
 * at once.
 */
export async function scrollBy(page: Page, top: number): Promise<void> {
	await page.evaluate(
		(y) =>
			new Promise<void>((resolve) => {
				const s = document.querySelector(
					'timetable-grid .concert-scroll',
				) as HTMLElement
				const before = s.scrollTop
				s.addEventListener('scrollend', () => resolve(), { once: true })
				s.scrollBy({ top: y, behavior: 'instant' })
				if (s.scrollTop === before) resolve()
			}),
		top,
	)
	await nextPaint(page)
}

/** The date group at the top edge of the timetable. */
export function topDate(page: Page): Promise<string | undefined> {
	return page.evaluate(() => {
		const scroll = document.querySelector(
			'timetable-grid .concert-scroll',
		) as HTMLElement
		const edge = scroll.getBoundingClientRect().top
		return [...scroll.querySelectorAll<HTMLElement>('[data-date-key]')].find(
			(g) => g.getBoundingClientRect().bottom > edge + 0.5,
		)?.dataset.dateKey
	})
}

/**
 * Click a concert card once it has dealt in.
 *
 * A card's deal-in (`lane-grid.css`) holds it at its first keyframe, turned
 * away and moved aside, through a delay that grows with its place in the row,
 * and then moves it into place. Playwright's stability check passes while the
 * card sits still in the delay, so a click can be aimed at that pose and press
 * where the card no longer is: it lands on the lane behind and the sheet stays
 * closed. Rare on a fast machine; on a CI runner it is the flake of
 * `artist-image-ui` "5.2a" (20 of 30 runs failed with the CPU throttled 8x).
 * Every click on a card goes through here.
 *
 * The card is scrolled into view first: a row outside the view has not
 * started its deal-in (its trigger has not fired), so waiting before the
 * scroll would never end. The wait is a poll bounded by `timeout`.
 */
export async function clickCard(
	card: Locator,
	options?: { timeout?: number },
): Promise<void> {
	await card.scrollIntoViewIfNeeded(options)
	await expect
		.poll(
			() =>
				card.evaluate((el) => {
					const host = el.closest('concert-card') ?? el
					return host
						.getAnimations({ subtree: true })
						.filter(
							(a) =>
								(a as CSSAnimation).animationName === 'deal-in' &&
								a.timeline instanceof DocumentTimeline &&
								a.playState !== 'finished',
						).length
				}),
			{ message: 'the card has not finished dealing in', ...options },
		)
		.toBe(0)
	await card.click(options)
}

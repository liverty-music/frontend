import { concertWire } from '../support/concert-wire'
import { fakeId } from '../support/fake-id'
import { recordSheetOpening } from '../support/sheet-open-record'
import { expect, type Page, test } from '../support/test'

/**
 * Closing a concert's detail sheet returns to the timetable URL the fan was on,
 * filters included, so a reload shows the same filtered timetable. It used to
 * rewrite the URL to a bare `/timetable`, dropping the filter still on screen.
 */

// "Closing keeps the active filters in the URL" once failed with the sheet not
// open after the card was clicked and passed on its retry, so keep the trace of
// a failed first run. Only here: recording every first run slows a spec with a
// large DOM past its timeout.
test.use({ trace: 'retain-on-first-failure' })

function localDate(offset: number) {
	const d = new Date()
	d.setDate(d.getDate() + offset)
	return {
		value: { year: d.getFullYear(), month: d.getMonth() + 1, day: d.getDate() },
	}
}

const artists = Array.from({ length: 3 }, (_, i) => ({
	id: fakeId(`artist-${i}`),
	name: `ARTIST ${i}`,
	mbid: '',
}))

const groups = Array.from({ length: 12 }, (_, i) => ({
	date: localDate(i + 1),
	home: [
		{
			id: { value: fakeId(`c-${i}`) },
			performers: [
				{
					id: { value: artists[i % 3].id },
					name: { value: artists[i % 3].name },
					mbid: { value: '' },
				},
			],
			series: { id: { value: fakeId(`s-${i}`) }, title: { value: 'Live' } },
			localDate: localDate(i + 1),
			venue: { name: { value: 'Zepp' }, adminArea: { value: 'JP-13' } },
			sourceUrl: { value: 'https://example.com' },
		},
	],
	nearby: [],
	away: [],
}))

async function prepare(page: Page): Promise<void> {
	await recordSheetOpening(page)
	await page.addInitScript((followed) => {
		localStorage.setItem('onboardingComplete', 'true')
		localStorage.setItem('onboarding.celebrationShown', '1')
		localStorage.setItem('guest.home', 'JP-13')
		localStorage.setItem(
			'guest.followedArtists',
			JSON.stringify(followed.map((artist) => ({ artist, hype: 'home' }))),
		)
	}, artists)
	await page.route('**/liverty_music.rpc.**', (route) =>
		route.fulfill({
			status: 200,
			contentType: 'application/json',
			body: route.request().url().includes('ListByArtists')
				? JSON.stringify(concertWire({ groups }))
				: '{}',
		}),
	)
}

function sheetOpen(page: Page): Promise<boolean> {
	return page.evaluate(
		() =>
			!!document.querySelector(
				'concert-sheet dialog[open], concert-sheet :popover-open',
			),
	)
}

/** Artists whose concerts are on the timetable. */
function shownArtists(page: Page): Promise<string[]> {
	return page.evaluate(() => [
		...new Set(
			[...document.querySelectorAll('[data-live-card] .artist-name')].map(
				(n) => n.textContent?.trim() ?? '',
			),
		),
	])
}

// @spec components/infrastructure/fan/web/route/timetable "Closing the deep-linked sheet does not reload the timetable"
test('@spec components/infrastructure/fan/web/route/timetable "Closing a deep-linked sheet returns to the filtered timetable URL"', async ({
	page,
}) => {
	await prepare(page)
	const lists: string[] = []
	page.on('request', (r) => {
		if (r.url().includes('ListByArtists')) lists.push(r.url())
	})
	await page.goto(`/timetable?concert=${fakeId('c-4')}`)
	await expect.poll(() => sheetOpen(page), { timeout: 15_000 }).toBe(true)
	await expect(page).toHaveURL(
		new RegExp(`/timetable\\?.*concert=${fakeId('c-4')}$`),
	)
	// The timetable element behind the sheet, to tell a remount apart.
	await page.evaluate(() => {
		;(document.querySelector('timetable-route') as HTMLElement).dataset.mark =
			'kept'
	})
	const listsBeforeClose = lists.length

	await page.keyboard.press('Escape')
	await expect.poll(() => sheetOpen(page)).toBe(false)
	// The filter the deep-link derived is in the URL…
	await expect(page).toHaveURL(`/timetable?artists=${fakeId('artist-1')}`)
	expect(await shownArtists(page)).toEqual(['ARTIST 1'])
	// …and closing neither navigated (the same timetable is mounted) nor
	// fetched the concerts again.
	await expect(page.locator('timetable-route[data-mark="kept"]')).toHaveCount(1)
	expect(lists.length).toBe(listsBeforeClose)

	// …so a reload shows the same filtered timetable.
	await page.reload()
	await page.locator('[data-live-card]').first().waitFor({ timeout: 15_000 })
	expect(await shownArtists(page)).toEqual(['ARTIST 1'])
})

test('@spec components/infrastructure/fan/web/route/timetable "Closing keeps the active filters in the URL"', async ({
	page,
}) => {
	await prepare(page)
	await page.goto(`/timetable?artists=${fakeId('artist-2')}`)
	await page.locator('[data-live-card]').first().waitFor({ timeout: 15_000 })
	expect(await shownArtists(page)).toEqual(['ARTIST 2'])

	await page.locator('[data-live-card]').first().click()
	await expect.poll(() => sheetOpen(page)).toBe(true)
	await expect(page).toHaveURL(/\/timetable\?artists=[^&]+&concert=/)

	await page.keyboard.press('Escape')
	await expect.poll(() => sheetOpen(page)).toBe(false)
	await expect(page).toHaveURL(`/timetable?artists=${fakeId('artist-2')}`)
})

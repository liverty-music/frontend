import { installAdmin } from '../support/admin'
import { flowShot } from '../support/flow-shot'
import { expect, test } from '../support/test'

/**
 * Merging two concerts in the real admin console: the dialog's focus and
 * layout need a browser. Its states are checked against the rendered route in
 * `test/admin/artist-concerts/artist-concerts-route.spec.ts`.
 */

const SPEC = 'components/infrastructure/admin/web/route/artist-concerts'

const concert = (eventId: string, venue: string, artistIds: string[]) => ({
	event: {
		id: { value: eventId },
		seriesId: { value: `s-${eventId}` },
		localDate: { value: { year: 2027, month: 3, day: 14 } },
		venue: { name: { value: venue } },
		inCatalog: true,
	},
	artistIds: artistIds.map((value) => ({ value })),
})

const response = (...concerts: ReturnType<typeof concert>[]) => ({
	concerts,
	series: concerts.map((c) => ({
		id: c.event.seriesId,
		title: { value: 'Dome Night' },
	})),
	artists: [
		{ id: { value: 'a-1' }, name: { value: 'HYDE' } },
		{ id: { value: 'a-2' }, name: { value: "L'Arc~en~Ciel" } },
	],
})

test(
	`@spec ${SPEC} "Merged into another Artist's concert"`,
	{ tag: '@flow' },
	async ({ page }) => {
		const source = concert('e-1', '東京ドーム', ['a-1'])
		const target = concert('e-2', 'Tokyo Dome', ['a-2'])
		let merged = false
		const log = await installAdmin(page, {
			'ArtistService/Get': {
				artist: { id: { value: 'a-1' }, name: { value: 'HYDE' } },
			},
			'ConcertService/ListByArtist': () => ({
				body: merged
					? response(concert('e-2', 'Tokyo Dome', ['a-1', 'a-2']))
					: response(source),
			}),
			'ConcertService/ListMergeTargets': response(target),
			'ConcertService/Merge': () => {
				merged = true
				return { body: {} }
			},
		})
		await page.goto('/artists/a-1/concerts')

		await page.getByRole('button', { name: 'Merge' }).click()
		const dialog = page.getByRole('dialog', { name: 'Merge concert' })
		await dialog.getByRole('radio', { name: /Tokyo Dome/ }).check()
		await flowShot(page, 'the concert to keep is chosen')
		await dialog.getByRole('button', { name: 'Merge' }).click()

		await expect(dialog).toBeHidden()
		await expect(page.locator('[data-event-id="e-2"]')).toBeVisible()
		await expect(page.locator('[data-event-id="e-1"]')).toHaveCount(0)
		expect(
			log.calls.find((c) => c.method === 'ConcertService/Merge')?.body,
		).toEqual({
			sourceEventId: { value: 'e-1' },
			targetEventId: { value: 'e-2' },
		})
	},
)

test('@spec components/infrastructure/admin/web/route/approved-concerts "Artist no Organizer represents"', async ({
	page,
}) => {
	const shown = concert('e-1', '東京ドーム', ['a-1'])
	await installAdmin(page, {
		'ConcertService/List': response(shown),
		'ArtistService/Get': {
			artist: { id: { value: 'a-1' }, name: { value: 'HYDE' } },
		},
		'ConcertService/ListByArtist': response(shown),
	})
	await page.goto('/approved-concerts')

	await page.getByRole('link', { name: 'All concerts of HYDE' }).click()

	await expect(page).toHaveURL(/\/artists\/a-1\/concerts$/)
	await expect(page.locator('[data-event-id="e-1"]')).toContainText('HYDE')
})

test('leads back to Approved Concerts, where it was opened from', async ({
	page,
}) => {
	const shown = concert('e-1', '東京ドーム', ['a-1'])
	await installAdmin(page, {
		'ConcertService/List': response(shown),
		'ArtistService/Get': {
			artist: { id: { value: 'a-1' }, name: { value: 'HYDE' } },
		},
		'ConcertService/ListByArtist': response(shown),
	})
	await page.goto('/artists/a-1/concerts')

	await page.getByRole('link', { name: 'Back to approved concerts' }).click()

	await expect(page).toHaveURL(/\/approved-concerts$/)
})

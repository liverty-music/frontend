import { concertWire } from '../support/concert-wire'
import { fakeId } from '../support/fake-id'
import {
	connectError,
	FAN_EMAIL,
	FAN_SUB,
	mockFanRpc,
	type RpcReply,
	seedSignedIn,
} from '../support/fan-auth'
import { expect, test } from '../support/test'
import { dateKey, localDate } from '../support/timetable'

// The first page load compiles the app on the dev server; allow for it.
test.describe.configure({ timeout: 90_000 })

const TIMETABLE = 'components/infrastructure/fan/web/route/timetable'
const ARTIST = fakeId('failed-date-artist')
const PAST = -30

/** One concert of the followed artist, `offset` days from today. */
function concertOn(offset: number) {
	return {
		date: localDate(offset),
		home: [
			{
				id: { value: fakeId(`failed-date-${offset}`) },
				performers: [
					{
						id: { value: ARTIST },
						name: { value: 'ARTIST' },
						mbid: { value: '' },
					},
				],
				series: {
					id: { value: fakeId(`failed-date-series-${offset}`) },
					title: { value: 'Live' },
				},
				localDate: localDate(offset),
				venue: { name: { value: 'Zepp' }, adminArea: { value: 'JP-13' } },
				sourceUrl: { value: 'https://example.com' },
			},
		],
		nearby: [],
		away: [],
	}
}

// A guest's list is read once for every date, so only a signed-in fan reads
// again for a picked date.
test(`@spec ${TIMETABLE} "The concerts of the picked date cannot be read" "The retry succeeds"`, async ({
	page,
}) => {
	let online = false
	await page.addInitScript(seedSignedIn, { sub: FAN_SUB, email: FAN_EMAIL })
	await page.addInitScript(() => {
		localStorage.setItem('onboardingComplete', 'true')
		localStorage.setItem('onboarding.celebrationShown', '1')
		localStorage.setItem('pwa.installed', 'true')
	})
	await mockFanRpc(page, {
		'UserService/Get': {
			user: {
				id: { value: FAN_SUB },
				email: { value: FAN_EMAIL },
				preferredLanguage: 'ja',
				home: { countryCode: 'JP', level1: 'JP-13' },
			},
		},
		'FollowService/List': {
			artists: [
				{
					artist: { id: { value: ARTIST }, name: { value: 'ARTIST' } },
					hype: 'HYPE_TYPE_HOME',
				},
			],
		},
		'ConcertService/ListFollowed': async (request): Promise<RpcReply> => {
			if (!('from' in request)) {
				return { body: concertWire({ groups: [concertOn(1)] }) }
			}
			return online
				? { body: concertWire({ groups: [concertOn(PAST), concertOn(1)] }) }
				: connectError('internal', 500)
		},
	})
	await page.goto('/timetable')
	const dates = page.locator('timetable-grid .date-group[data-date-key]')
	await expect(dates).toHaveCount(1, { timeout: 30_000 })

	await page.click('action-menu .action-menu-toggle')
	await page.click('action-menu .fab-item[data-action-id="filter"]')
	const sheet = page.locator('artist-filter-bar bottom-sheet')
	await sheet.locator('.date-facet-toggle').click()
	await sheet.locator('#filter-from-input').fill(dateKey(PAST))
	await sheet.getByRole('button', { name: '完了' }).click()

	const error = page.locator('timetable-route page-error')
	await expect(error).toBeVisible()
	await expect(dates).toHaveCount(0)
	await expect(page).toHaveURL(new RegExp(`from=${dateKey(PAST)}`))

	online = true
	await error.getByRole('button').click()
	await expect(dates).toHaveCount(2)
	await expect(dates.first()).toHaveAttribute('data-date-key', dateKey(PAST))
	await expect(error).toHaveCount(0)
})

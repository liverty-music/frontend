import en from '../../src/locales/en/translation.json' with { type: 'json' }
import { concertWire } from '../support/concert-wire'
import { fakeId } from '../support/fake-id'
import { seedSignedInFan } from '../support/fan-shell'
import { expect, type Route, test } from '../support/test'

/**
 * The service worker sends no change again by itself. Runs against the built
 * app (`playwright.pwa.config.mjs`), the only one with a service worker.
 */

const EVENT_ID = fakeId('write-not-resent-event')
const FOLLOW = '**/liverty_music.rpc.follow.v1.FollowService/Follow'
/** Where the worker of earlier releases kept a write to send it again. */
const QUEUE_DATABASE = 'workbox-background-sync'

function concert() {
	return {
		id: { value: EVENT_ID },
		performers: [
			{
				id: { value: fakeId('write-not-resent-artist') },
				name: { value: 'The Band' },
				mbid: { value: '' },
			},
		],
		series: {
			id: { value: fakeId('write-not-resent-series') },
			title: { value: 'XX Tour' },
			publishState: 'PUBLISH_STATE_PUBLISHED',
		},
		localDate: { value: { year: 2099, month: 1, day: 1 } },
		venue: { name: { value: 'Zepp' }, adminArea: { value: 'JP-13' } },
	}
}

const databaseNames = () =>
	indexedDB.databases().then((all) => all.map((database) => database.name))

test('@spec components/infrastructure/fan/web/global/app-shell "Connection lost during a follow"', async ({
	page,
	context,
}) => {
	await seedSignedInFan(
		page,
		{ language: 'en' },
		{
			'ConcertService/Get': concertWire({ concert: concert() }),
			'ConcertService/ListBySeries': concertWire({ concerts: [concert()] }),
		},
	)
	let lost = true
	const sent: string[] = []
	const follow = (route: Route) => {
		sent.push(route.request().url())
		return lost
			? route.abort('internetdisconnected')
			: route.fulfill({ contentType: 'application/json', body: '{}' })
	}
	// The page's own request, and one a service worker sends for it.
	await page.route(FOLLOW, follow)
	await context.route(FOLLOW, follow)

	await page.goto(`/concerts/${EVENT_ID}`)
	await page.waitForFunction(() => navigator.serviceWorker.controller !== null)
	const button = page.getByTestId('event-follow')
	await button.click()
	await expect(
		page.locator('snack-bar .snack-item', {
			hasText: en.concert.follow.failed,
		}),
	).toBeVisible()

	// The connection returns and the app starts again: nothing waits to be sent.
	lost = false
	await page.reload()
	await expect(button).toHaveAttribute('aria-pressed', 'false')
	expect(await page.evaluate(databaseNames)).not.toContain(QUEUE_DATABASE)
	expect(sent).toHaveLength(1)
})

test('a write an earlier release kept is deleted when the worker takes over', async ({
	page,
}) => {
	// A file of the origin that starts no app, so no worker is there yet.
	await page.goto('/robots.txt')
	await page.evaluate(
		(name) =>
			new Promise<void>((resolve, reject) => {
				const open = indexedDB.open(name)
				open.onsuccess = () => {
					open.result.close()
					resolve()
				}
				open.onerror = () => reject(open.error)
			}),
		QUEUE_DATABASE,
	)
	expect(await page.evaluate(databaseNames)).toContain(QUEUE_DATABASE)

	await page.goto('/')

	await expect
		.poll(() => page.evaluate(databaseNames), { timeout: 30_000 })
		.not.toContain(QUEUE_DATABASE)
})

import { expect, type Page, test } from '@playwright/test'

import { concertWire } from '../support/concert-wire'
import { fakeId } from '../support/fake-id'
import { openShell, seedSignedInFan, tapTab } from '../support/fan-shell'
import { localDate, nextPaint } from '../support/timetable'
import { mockBackend } from '../support/virtual-ticket-backend'

// A tab the fan comes back to shows what it last showed, and stays where it is
// while the live data is read.

test.use({
	viewport: { width: 412, height: 839 },
	isMobile: true,
	hasTouch: true,
})

/** Every RPC takes a while, so what shows during the read is seen. */
async function slowBackend(page: Page): Promise<void> {
	await page.route('**/liverty_music.rpc.**', async (route) => {
		await new Promise((done) => setTimeout(done, 150))
		return route.fallback()
	})
}

interface Seen {
	tops: number[]
	notices: string[]
	cards: number
}

/** Record, from now on and on every frame, the first event's place. */
const watchTickets = (page: Page) =>
	page.evaluate(() => {
		const tops = new Set<number>()
		const notices = new Set<string>()
		const cards = new Set<Element>()
		const read = () => {
			const card = document.querySelector('ticket-event')
			const box = document.querySelector('.tickets-event')
			if (card && box) {
				cards.add(card)
				tops.add(Math.round(box.getBoundingClientRect().top))
			}
			for (const notice of document.querySelectorAll('.tickets-notice'))
				notices.add(notice.textContent?.trim() ?? '')
			requestAnimationFrame(read)
		}
		read()
		;(window as unknown as { seen: () => Seen }).seen = () => ({
			tops: [...tops],
			notices: [...notices],
			cards: cards.size,
		})
	})

const seen = (page: Page) =>
	page.evaluate(() => (window as unknown as { seen: () => Seen }).seen())

// One test per device, run by the loop below:
// @spec components/infrastructure/fan/web/route/tickets "Back on the Tickets tab with a connection" (the entry device)
// @spec components/infrastructure/fan/web/route/tickets "Back on the Tickets tab on another device" (another device)
for (const device of ['the entry device', 'another device'] as const) {
	test(`the Tickets tab on ${device} stays in place while the live list is read`, async ({
		page,
	}) => {
		await seedSignedInFan(page)
		const backend = await mockBackend(page)
		if (device === 'another device') {
			await page.route('**/*WalletPublicKeyService/Get', (route) =>
				route.fulfill({
					json: { walletPublicKey: { publicKey: { value: 'AAAA' } } },
				}),
			)
		}
		await slowBackend(page)

		// The first visit saves the list and the device check.
		const checked = () =>
			page.waitForResponse('**/*WalletPublicKeyService/Get', {
				timeout: 30_000,
			})
		const firstCheck = checked()
		await openShell(page, '/tickets')
		await firstCheck
		await expect(page.locator('.tickets-event')).toBeVisible()
		const notice = page.locator('.tickets-notice')
		await expect(notice).toHaveCount(device === 'another device' ? 1 : 0)
		await tapTab(page, 'my-artists')
		await expect(page).toHaveURL(/\/my-artists$/)

		// Admitted meanwhile, so the rows say when the live list has arrived.
		backend.admit()
		await watchTickets(page)
		const secondCheck = checked()
		await tapTab(page, 'tickets')
		await secondCheck
		await expect(page.locator('.tickets-event')).toContainText('入場済み')
		await nextPaint(page)

		const { tops, notices, cards } = await seen(page)
		expect(tops, 'top edge of the event on every frame').toHaveLength(1)
		expect(cards, 'event cards built').toBe(1)
		expect(notices).toHaveLength(device === 'another device' ? 1 : 0)
		expect(notices.join()).not.toContain('接続できない')
	})
}

// @spec components/infrastructure/fan/web/route/timetable "Left at the top under the install card"
test('the Timetable left at its top, under the prompt card, opens there again', async ({
	page,
}) => {
	const artist = { id: { value: fakeId('artist') }, name: { value: 'ARTIST' } }
	const groups = Array.from({ length: 20 }, (_, i) => ({
		date: localDate(i + 1),
		home: [
			{
				id: { value: fakeId(`c-${i}`) },
				performers: [artist],
				series: { id: { value: fakeId(`s-${i}`) }, title: { value: 'Live' } },
				localDate: localDate(i + 1),
				venue: { name: { value: 'Zepp' }, adminArea: { value: 'JP-13' } },
			},
		],
		nearby: [],
		away: [],
	}))
	await seedSignedInFan(
		page,
		{ installOffer: true },
		{
			'ConcertService/ListFollowed': concertWire({ groups }),
			'FollowService/List': { artists: [{ artist, hype: 'HYPE_TYPE_HOME' }] },
		},
	)
	await openShell(page, '/timetable')
	const place = () =>
		page
			.locator('timetable-grid .concert-scroll')
			.evaluate((list) => Math.round(list.scrollTop))
	const firstDate = page.locator('timetable-grid [data-date-key]').first()
	const card = page.locator('timetable-grid prompt-card')
	await expect(firstDate).toBeVisible()
	await expect(card).toBeInViewport()
	expect(await place()).toBe(0)

	await tapTab(page, 'my-artists')
	await expect(page).toHaveURL(/\/my-artists$/)
	await tapTab(page, 'timetable')
	await expect(firstDate).toBeVisible()

	await expect(card).toBeInViewport({ ratio: 1 })
	expect(await place()).toBe(0)
})

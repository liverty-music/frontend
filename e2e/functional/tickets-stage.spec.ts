import { expect, type Page, test, type TestInfo } from '@playwright/test'

import { mockFanRpc } from '../support/fan-auth'
import { mockBackend } from '../support/virtual-ticket-backend'

// The Tickets screen's stage on the built app: before the day, on the day,
// after entry, with no tickets, and offline without a cover image.

const TICKETS = 'components/infrastructure/fan/web/route/tickets'

test.use({ viewport: { width: 390, height: 844 } })

const card = (page: Page) => page.locator('.tickets-event')

async function open(page: Page): Promise<void> {
	await page.goto('/tickets')
	await expect(card(page)).toBeVisible({ timeout: 30_000 })
}

/** The loops that are running anywhere in the card. */
const running = (page: Page) =>
	card(page).evaluate(
		(el) =>
			el.getAnimations({ subtree: true }).filter(
				(a) =>
					a.playState === 'running' &&
					// A loop: the cover fading in once it has arrived is not one.
					a.effect?.getComputedTiming().iterations === Number.POSITIVE_INFINITY,
			).length,
	)

const shot = (page: Page, info: TestInfo, name: string) =>
	page.screenshot({ path: info.outputPath(`${name}.png`) })

test('ten days before: the cover, the countdown and a moving stage', async ({
	page,
}, info) => {
	await mockBackend(page)
	await open(page)

	await expect(page.getByTestId('tickets-countdown')).toHaveText('あと10日!')
	await expect(page.getByTestId('tickets-cover')).toBeVisible()
	await expect(page.getByTestId('tickets-event-artist')).toContainText(
		'The Band',
	)
	await expect(card(page)).toHaveAttribute('data-motion', 'running')
	expect(await running(page)).toBeGreaterThan(0)
	await expect(page.locator('.confetti')).toHaveCount(0)
	await shot(page, info, 'before')
})

test('on the day: the greeting, the wording and the confetti', async ({
	page,
}, info) => {
	await mockBackend(page, { daysAhead: 0 })
	await open(page)

	await expect(page.getByTestId('tickets-countdown')).toHaveText('ついに当日!!')
	await expect(page.getByTestId('tickets-show-code')).toHaveText(
		'QRコードを出して入場!',
	)
	await expect(page.getByTestId('tickets-line').first()).toHaveText(
		'入口でQRを見せてね',
	)
	await expect(page.locator('.confetti').first()).toBeAttached()
	await shot(page, info, 'today')
})

test('after entry: 参戦済み and the stamp, standing still', async ({
	page,
}, info) => {
	const backend = await mockBackend(page, { daysAhead: 0 })
	backend.admit()
	await open(page)

	await expect(page.getByTestId('tickets-countdown')).toHaveText('参戦済み')
	await expect(page.getByTestId('tickets-stamp')).toHaveText('入場済')
	await expect(card(page)).toHaveAttribute('data-motion', 'off')
	// Polled: the cover's skeleton shimmers until the image has arrived.
	await expect.poll(() => running(page)).toBe(0)
	await shot(page, info, 'entered')
})

test(`@spec ${TICKETS} "No tickets yet"`, async ({ page }, info) => {
	await mockBackend(page)
	await mockFanRpc(page, { 'TicketService/List': { tickets: [] } })
	await page.goto('/tickets')

	await expect(
		page.getByRole('heading', {
			name: 'Liverty Music でチケットをゲットして ここに思い出を集めよう!!',
		}),
	).toBeVisible({ timeout: 30_000 })
	await shot(page, info, 'empty')
	await page
		.locator('tickets-route')
		.getByRole('link', { name: 'タイムテーブルを見る' })
		.click()
	await page.waitForURL((url) => url.pathname === '/timetable')
})

test('offline without a cover image: the drawn stage stands', async ({
	page,
}, info) => {
	await mockBackend(page, { cover: false })
	await open(page)
	await expect(page.getByTestId('tickets-line').first()).toBeVisible()

	await page.route('**/*TicketService/List', (route) => route.abort())
	await open(page)

	await expect(page.getByTestId('tickets-event-artist')).toContainText(
		'The Band',
	)
	await expect(page.getByTestId('tickets-cover')).toHaveCount(0)
	await expect(page.locator('.ticket-stage-beam')).toHaveCount(3)
	await expect(page.getByTestId('tickets-countdown')).toHaveText('あと10日!')
	await shot(page, info, 'offline')
})

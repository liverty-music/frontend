import ja from '../../src/locales/ja/translation.json' with { type: 'json' }
import {
	ARTIST,
	CONCERT_ID,
	type Failure,
	INTERNAL,
	openFailingServer,
	TOO_MANY,
} from '../support/failing-server'
import { connectError } from '../support/fan-auth'
import { enableAnalytics, named, recordPostHog } from '../support/posthog'
import { expect, type Page, test } from '../support/test'

/**
 * What the fan is told when something fails, in the running app: the page
 * error in the place of what could not be read, and the snack of an action.
 */

// The first page load compiles the app on the dev server; allow for it.
test.describe.configure({ timeout: 90_000 })
test.use({ viewport: { width: 390, height: 844 }, locale: 'ja-JP' })

const SPEC = 'components/infrastructure/fan/web/global/error-messages'
const UI = 'components/infrastructure/fan/web/global/ui-primitives'

const pageError = (page: Page) => page.locator('page-error')
const retry = (page: Page) => page.getByTestId('page-error-retry')
const rows = (page: Page) => page.locator('.artist-row')
const snacks = (page: Page) => page.locator('.snack-item')
const spinner = (page: Page) =>
	page.locator('[data-testid="page-error-retry"][data-busy]')

/** The title and the text of a cause, as they stand on the page error. */
async function expectCause(
	page: Page,
	cause: 'offline' | 'tooMany' | 'noAnswer' | 'service',
): Promise<void> {
	const alert = pageError(page).getByRole('alert')
	await expect(alert.getByRole('heading')).toHaveText(ja.failure[cause].title, {
		timeout: 30_000,
	})
	await expect(alert.locator('p')).toHaveText(ja.failure[cause].body)
}

/** What each screen reads first, and where it stands. */
const SCREENS = [
	['Timetable', '/timetable', 'ConcertService/ListFollowed'],
	['My Artists', '/my-artists', 'FollowService/List'],
	['Tickets', '/tickets', 'TicketService/List'],
	['a Concert page', `/concerts/${CONCERT_ID}`, 'ConcertService/Get'],
] as const

for (const [screen, address, method] of SCREENS) {
	test(`@spec ${SPEC} "A whole screen cannot be read" (${screen})`, async ({
		page,
		context,
	}) => {
		const server = await openFailingServer(page)
		for (const [failure, cause] of [
			[INTERNAL, 'service'],
			['no answer', 'noAnswer'],
			[TOO_MANY, 'tooMany'],
		] as [Failure, 'service' | 'noAnswer' | 'tooMany'][]) {
			server.fail(failure, method)
			await page.goto(address)
			// @spec components/infrastructure/fan/web/global/error-messages "Service"
			// @spec components/infrastructure/fan/web/global/error-messages "Too many"
			await expectCause(page, cause)
			await expect(pageError(page)).toHaveCount(1)
			// Nothing of the error's own text.
			await expect(page.locator('body')).not.toContainText('internal')
		}

		// The screen is open and its next read finds no connection.
		// @spec components/infrastructure/fan/web/global/error-messages "Offline"
		server.fail('no answer', method)
		await context.setOffline(true)
		await retry(page).click()
		await expectCause(page, 'offline')
	})
}

/**
 * What stands right above and right below the free area of each screen;
 * nothing stands above a Concert page.
 */
const CENTRED = [
	['/timetable', 'ConcertService/ListFollowed', '.stage-header', '.nav-tab'],
	[
		'/timetable/pick',
		'ConcertService/ListFollowed',
		'.pick-places',
		'.pick-footer',
	],
	['/my-artists', 'FollowService/List', 'page-header header', '.nav-tab'],
	[
		'/discovery?view=concerts',
		'ConcertService/ListByLocation',
		'.stage-header',
		'.nav-tab',
	],
	['/tickets', 'TicketService/List', 'page-header header', '.nav-tab'],
	[
		'/notifications',
		'NotificationService/List',
		'page-header header',
		'.nav-tab',
	],
	['/settings/plan', 'FollowPlanService/Get', 'page-header header', '.nav-tab'],
	[`/concerts/${CONCERT_ID}`, 'ConcertService/Get', null, '.nav-tab'],
] as const

for (const [address, method, above, below] of CENTRED) {
	// @spec components/infrastructure/fan/web/global/ui-primitives "A screen that fails to load"
	test(`the page error of ${address} stands in the middle of its free area`, async ({
		page,
	}) => {
		const server = await openFailingServer(page)
		server.fail(INTERNAL, method)
		await page.goto(address)
		await expectCause(page, 'service')
		const box = async (selector: string) => {
			const rect = await page.locator(selector).first().boundingBox()
			if (!rect) throw new Error(`${selector} is not shown`)
			return rect
		}
		const error = await box('.page-error')
		const top = above ? await box(above) : { y: 0, height: 0 }
		const room = {
			above: error.y - (top.y + top.height),
			below: (await box(below)).y - (error.y + error.height),
		}
		expect(room.above).toBeGreaterThan(0)
		expect(Math.abs(room.above - room.below)).toBeLessThanOrEqual(24)
		const middle = (page.viewportSize()?.width ?? 0) / 2
		expect(Math.abs(error.x + error.width / 2 - middle)).toBeLessThanOrEqual(8)
	})
}

test(`@spec ${SPEC} "No answer"`, async ({ page }) => {
	const server = await openFailingServer(page)
	server.fail('never', 'ConcertService/ListFollowed')
	await page.goto('/timetable')
	await expectCause(page, 'noAnswer')
})

test.describe('trying again', () => {
	test(`@spec ${UI} "It fails again" @spec ${UI} "It fails for another reason"`, async ({
		page,
	}) => {
		const server = await openFailingServer(page)
		server.fail(INTERNAL, 'FollowService/List')
		await page.goto('/my-artists')
		await expectCause(page, 'service')
		// The typeface comes from Google Fonts and may replace the fallback while
		// the page error is read again, which moves the button too.
		await page.evaluate(() => document.fonts.ready)
		const before = await retry(page).boundingBox()

		const tapped = Date.now()
		await retry(page).click()
		await expect(spinner(page)).toBeVisible()
		// The page error stands while it is read again.
		await expect(pageError(page).getByRole('heading')).toBeVisible()
		const tried = pageError(page).getByRole('status')
		await expect(tried).toHaveText(
			/^\d{2}:\d{2} に試しました。まだ読み込めません。$/,
		)
		expect(Date.now() - tapped).toBeGreaterThanOrEqual(500)
		await expect(spinner(page)).toHaveCount(0)
		expect(await retry(page).boundingBox()).toEqual(before)
		await expect(retry(page)).toBeFocused()

		server.fail(TOO_MANY, 'FollowService/List')
		await retry(page).click()
		await expectCause(page, 'tooMany')
	})

	test(`@spec ${UI} "It succeeds"`, async ({ page }) => {
		const server = await openFailingServer(page)
		server.fail(INTERNAL, 'FollowService/List')
		await page.goto('/my-artists')
		await expectCause(page, 'service')

		server.recover()
		await retry(page).click()
		await expect(rows(page)).toHaveCount(1)
		await expect(pageError(page)).toHaveCount(0)
	})

	test(`@spec ${SPEC} "The device is wrong about its connection"`, async ({
		page,
		context,
	}) => {
		const server = await openFailingServer(page)
		server.fail('no answer', 'FollowService/List')
		await page.goto('/my-artists')
		await expectCause(page, 'noAnswer')

		// The browser says it is offline, and the mocked backend still answers.
		await context.setOffline(true)
		server.recover()
		const reads = server.count('FollowService/List')
		await retry(page).click()
		await expect(rows(page)).toHaveCount(1)
		expect(server.count('FollowService/List')).toBeGreaterThan(reads)
	})
})

test.describe('a part of a screen, when the connection returns', () => {
	const ORDER_ID = '00000000-0000-4000-8000-000000000001'
	const TICKETS = {
		'OrderService/Get': {
			order: {
				id: { value: ORDER_ID },
				status: 'ORDER_STATUS_PAID',
				amount: '16000',
				currency: 'JPY',
			},
		},
		'TicketService/List': {
			tickets: [
				{
					id: { value: '00000000-0000-4000-8000-000000000003' },
					orderId: { value: ORDER_ID },
					eventId: { value: CONCERT_ID },
					status: 'TICKET_STATUS_ISSUED',
				},
			],
		},
		'WalletPublicKeyService/Get': () => connectError('not_found', 404),
		'WalletPublicKeyService/Register': { replacedOtherKey: false },
	}

	/** What is missing, and the cause's advice: the rest of the screen is there. */
	async function expectPart(page: Page, title: string): Promise<void> {
		const alert = pageError(page).getByRole('alert')
		await expect(alert.getByRole('heading')).toHaveText(title, {
			timeout: 30_000,
		})
		await expect(alert.locator('p')).toHaveText(ja.failure.noAnswer.body)
	}

	async function reconnect(page: Page): Promise<void> {
		await page.context().setOffline(true)
		await page.context().setOffline(false)
	}

	// @spec components/infrastructure/fan/web/global/ui-primitives "The title names the missing part"
	test('the Event of an Order is read again, and the payment stays', async ({
		page,
	}) => {
		const server = await openFailingServer(page, { answers: TICKETS })
		server.fail('no answer', 'ConcertService/Get')
		await page.goto(`/orders/${ORDER_ID}`)
		await expectPart(page, ja.order.event.unavailable)
		await expect(page.getByText('￥16,000')).toBeVisible()

		server.recover()
		await reconnect(page)
		await expect(page.getByTestId('order-event')).toBeVisible()
		await expect(pageError(page)).toHaveCount(0)
		expect(server.count('OrderService/Get')).toBe(1)
	})

	// @spec components/infrastructure/fan/web/route/tickets "The event of a ticket cannot be read"
	// @spec components/infrastructure/fan/web/route/tickets "The event of a ticket is read again"
	test('the event of a ticket is read again, and the ticket stays', async ({
		page,
	}) => {
		const server = await openFailingServer(page, { answers: TICKETS })
		server.fail('no answer', 'ConcertService/Get')
		await page.goto('/tickets')
		await expectCause(page, 'noAnswer')
		const card = page.locator('ticket-event')
		await expect(card).toContainText(ja.tickets.event.unknown)
		await expect(page.getByTestId('tickets-row')).toBeVisible()
		await expect(page.getByTestId('tickets-show-code')).toBeEnabled()

		server.recover()
		await reconnect(page)
		await expect(page.getByTestId('event-date')).toBeVisible()
		await expect(pageError(page)).toHaveCount(0)
		await expect(card).not.toContainText(ja.tickets.event.unknown)
		expect(server.count('TicketService/List')).toBe(1)
	})

	// @spec components/infrastructure/fan/web/route/tickets "The check gets no answer"
	// @spec components/infrastructure/fan/web/route/tickets "The connection returns"
	test('the entry device is checked again, and the tickets stay', async ({
		page,
	}) => {
		const server = await openFailingServer(page, { answers: TICKETS })
		server.fail('no answer', 'WalletPublicKeyService/Get')
		await page.goto('/tickets')
		await expectPart(page, ja.tickets.device.failed)
		await expect(page.locator('ticket-event')).toBeVisible()

		server.recover()
		await reconnect(page)
		await expect(pageError(page)).toHaveCount(0)
		await expect(
			page.getByRole('button', { name: ja.tickets.code.show }),
		).toBeEnabled()
	})
})

test.describe('when the connection returns', () => {
	test(`@spec ${UI} "The connection returns" @spec ${UI} "Still no answer"`, async ({
		page,
		context,
	}) => {
		const server = await openFailingServer(page)
		server.fail('no answer', 'FollowService/List')
		await page.goto('/my-artists')
		await expectCause(page, 'noAnswer')
		await context.setOffline(true)
		await retry(page).click()
		await expectCause(page, 'offline')
		await expect(spinner(page)).toHaveCount(0)

		// The first time the backend still does not answer: one read, no more.
		const reads = server.count('FollowService/List')
		await context.setOffline(false)
		await expectCause(page, 'noAnswer')
		await expect(spinner(page)).toHaveCount(0)
		const once = server.count('FollowService/List')
		expect(once).toBeGreaterThan(reads)
		// A fixed wait: nothing signals that no read follows.
		// eslint-disable-next-line playwright/no-wait-for-timeout
		await page.waitForTimeout(2_000)
		expect(server.count('FollowService/List')).toBe(once)

		server.recover()
		await context.setOffline(true)
		await context.setOffline(false)
		await expect(rows(page)).toHaveCount(1)
	})

	test('a service that failed is not read again by itself', async ({
		page,
		context,
	}) => {
		const server = await openFailingServer(page)
		server.fail(INTERNAL, 'FollowService/List')
		await page.goto('/my-artists')
		await expectCause(page, 'service')
		const reads = server.count('FollowService/List')
		await context.setOffline(true)
		await context.setOffline(false)
		// A fixed wait: nothing signals that no read follows.
		// eslint-disable-next-line playwright/no-wait-for-timeout
		await page.waitForTimeout(1_000)
		expect(server.count('FollowService/List')).toBe(reads)
	})
})

test(`@spec ${SPEC} "An action fails on a screen" @spec ${SPEC} "Without a connection"`, async ({
	page,
	context,
}) => {
	const server = await openFailingServer(page)
	await page.goto('/my-artists')
	const level = page.locator('.artist-row .hype-dot[data-active="true"]')
	await expect(level).toHaveAttribute('data-level', 'home', {
		timeout: 30_000,
	})

	server.fail('no answer', 'FollowService/SetHype')
	await context.setOffline(true)
	await page.locator('.artist-row .hype-label').nth(3).click()

	// @spec components/infrastructure/fan/web/global/snack-bar "The screen shows the saved value again"
	await expect(snacks(page)).toHaveAttribute('data-severity', 'error', {
		timeout: 30_000,
	})
	await expect(snacks(page)).toContainText('Hype を変更できませんでした')
	await expect(snacks(page)).toContainText('インターネットにつながっていません')
	await expect(snacks(page)).toHaveCount(1)
	await expect(level).toHaveAttribute('data-level', 'home')
	await expect(rows(page)).toContainText(ARTIST.name)
})

test(`@spec ${SPEC} "An error nobody expected"`, async ({ page }) => {
	await openFailingServer(page)
	await enableAnalytics(page)
	const events = await recordPostHog(page)
	await page.goto('/my-artists')
	await expect(rows(page)).toHaveCount(1, { timeout: 30_000 })

	await page.evaluate(() => {
		setTimeout(() => {
			throw new Error('nobody expected this')
		}, 0)
	})

	await expect
		.poll(() => named(events, '$exception'), { timeout: 30_000 })
		.toHaveLength(1)
	await expect(rows(page)).toHaveCount(1)
	await expect(pageError(page)).toHaveCount(0)
	await expect(snacks(page)).toHaveCount(0)
	await expect(page.locator('dialog[open]')).toHaveCount(0)
})

test.describe('a screen that cannot be opened', () => {
	/** The code of My Artists' screen, in a build and on the dev server. */
	const MY_ARTISTS_CODE = /my-artists-route[^/]*\.(js|ts)(\?|$)/

	test(`@spec ${SPEC} "A screen fails to open"`, async ({ page, context }) => {
		await openFailingServer(page)
		// Before the start, which fetches the other screens' code when idle.
		await page.route(MY_ARTISTS_CODE, (route) => route.abort())
		await page.goto('/settings')
		await expect(page.getByTestId('settings-sign-out-group')).toBeVisible({
			timeout: 30_000,
		})
		// With a connection the app reloads once for a missing file.
		await context.setOffline(true)
		await page.locator('.nav-tab[data-nav="my-artists"]').click()

		await expect(snacks(page)).toContainText(ja.failure.openScreen)
		await expect(snacks(page)).toContainText(ja.failure.offline.title)
		await expect(page.locator('page-header h1')).toHaveText(ja.nav.settings)
		await expect(page.getByTestId('settings-sign-out-group')).toBeVisible()
		await expect(pageError(page)).toHaveCount(0)
	})

	test(`@spec ${SPEC} "The first screen fails to open"`, async ({ page }) => {
		await openFailingServer(page)
		await enableAnalytics(page)
		const events = await recordPostHog(page)
		await page.route(MY_ARTISTS_CODE, (route) => route.abort())
		await page.goto('/my-artists')

		await expectCause(page, 'noAnswer')
		await expect(snacks(page)).toHaveCount(0)
		await expect
			.poll(() => JSON.stringify(named(events, '$exception')), {
				timeout: 30_000,
			})
			.toContain('router_navigation_error')
		await expectCause(page, 'noAnswer')

		await page.unroute(MY_ARTISTS_CODE)
		await retry(page).click()
		await expect(rows(page)).toHaveCount(1, { timeout: 30_000 })
		await expect(page).toHaveURL(/\/my-artists$/)
		await expect(pageError(page)).toHaveCount(0)
	})
})

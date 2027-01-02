import {
	connectError,
	FAN_EMAIL,
	FAN_SUB,
	mockFanRpc,
	seedSignedIn,
} from '../support/fan-auth'
import { enableAnalytics, named, recordPostHog } from '../support/posthog'
import { expect, type Page, test } from '../support/test'

// The first page load compiles the app on the dev server; allow for it.
test.describe.configure({ timeout: 60_000 })

/**
 * The notification center and the bell against a mocked `NotificationService`
 * that keeps read state, so a marked notification stays read in the next List.
 * The push itself is not here: a notification a fan opens from the operating
 * system arrives as the link the Service Worker opens, with `?notification=`.
 */

const CAPABILITY = 'stories/review-received-notifications'
const ROUTE = 'components/infrastructure/fan/web/route/notifications'
const SERVICE_WORKER = 'components/infrastructure/fan/web/global/service-worker'
const USER = {
	user: {
		id: { value: '00000000-0000-4000-8000-c00000000002' },
		email: { value: FAN_EMAIL },
		preferredLanguage: 'ja',
		home: { countryCode: 'JP', level1: 'JP-13' },
	},
}

const ID = (n: number) => `019a0000-0000-7000-8000-00000000000${n}`
const BODY = {
	headline: '抽選は落選となりました。',
	detail: '【11/20】ぴあアリーナMM',
	tourTitle: '前世 2026',
}

interface Stored {
	id: string
	title: string
	url: string
	read: boolean
	/** A NotificationType name without its prefix; a lottery loss by default. */
	type?: string
}

/** Signed in, with a mocked backend holding `stored`. */
async function openAs(
	page: Page,
	stored: Stored[],
	options: { markingFails?: boolean } = {},
): Promise<void> {
	await page.context().addInitScript(seedSignedIn, {
		sub: FAN_SUB,
		email: FAN_EMAIL,
	})
	await page.context().addInitScript(() => {
		localStorage.setItem('onboarding.celebrationShown', '1')
		localStorage.setItem('pwa.installed', 'true')
	})
	await mockFanRpc(page, {
		'UserService/Get': USER,
		'NotificationService/List': () => ({
			body: {
				notifications: stored.map((n) => ({
					id: { value: n.id },
					userId: { value: USER.user.id.value },
					type: `NOTIFICATION_TYPE_${n.type ?? 'LOTTERY_LOSS'}`,
					title: n.title,
					body: BODY,
					link: n.url,
					createTime: new Date(Date.now() - 2 * 3_600_000).toISOString(),
					readTime: n.read ? new Date().toISOString() : undefined,
				})),
			},
		}),
		'NotificationService/MarkRead': (body) => {
			if (options.markingFails) return connectError('unavailable', 503)
			const id = (body.notificationId as { value: string }).value
			for (const n of stored) if (n.id === id) n.read = true
			return { body: {} }
		},
	})
}

const lotteryLoss = (n: number, read = false): Stored => ({
	id: ID(n),
	title: `ヨルシカ ${n}`,
	url: '/tickets',
	read,
})
const bellBadge = (page: Page) => page.getByTestId('notification-bell-badge')
const items = (page: Page) => page.getByTestId('notifications-item')

test.describe('the notification center', () => {
	test(`@spec ${CAPABILITY} "Fan without push" @spec ${ROUTE} "Push never reached the fan"`, async ({
		page,
	}) => {
		// No PushSubscription exists: the notification is listed all the same.
		await openAs(page, [lotteryLoss(1)])

		await page.goto('/tickets')
		await page.getByTestId('notification-bell').click()

		await expect(page).toHaveURL(/\/notifications$/)
		await expect(items(page)).toHaveCount(1)
		await expect(items(page).first()).toContainText('ヨルシカ')
		await expect(items(page).first()).toContainText('抽選は落選となりました。')
		await expect(items(page).first()).toContainText('2時間前')
	})

	test('each kind has its icon, and a tap opens its link', async ({
		page,
	}, info) => {
		const kinds = [
			['LOTTERY_WIN', 'ticket'],
			['SALES_REMINDER', 'clock'],
			['NEW_CONCERTS', 'music'],
			['LOTTERY_LOSS', 'x-circle'],
			['ORDER_REFUNDED', 'alert-triangle'],
		]
		const stored = kinds.map(([type], i) => ({
			...lotteryLoss(i + 1, i === 4),
			type,
		}))
		await openAs(page, stored)
		await page.setViewportSize({ width: 390, height: 844 })

		await page.goto('/notifications')

		await expect(items(page)).toHaveCount(5)
		for (const [i, [, icon]] of kinds.entries()) {
			await expect(
				items(page).nth(i).locator('.notifications-item-icon'),
			).toHaveAttribute('data-icon', icon)
		}
		await page.screenshot({
			path: info.outputPath('kinds.png'),
			animations: 'disabled',
		})
		await items(page).first().click()
		await expect(page).toHaveURL(/\/tickets$/)
		await expect.poll(() => stored[0].read).toBe(true)
	})

	test(`@spec ${CAPABILITY} "Fan with push"`, async ({ page }) => {
		// A dismissed push never calls MarkRead: it stays listed and unread.
		await openAs(page, [lotteryLoss(1)])

		await page.goto('/notifications')

		await expect(items(page)).toHaveCount(1)
		await expect(page.getByTestId('notifications-unread')).toHaveCount(1)
		await expect(bellBadge(page)).toHaveText('1')
	})

	test(`@spec ${CAPABILITY} "Three arrive at once"`, async ({ page }) => {
		await openAs(page, [lotteryLoss(1), lotteryLoss(2), lotteryLoss(3)])

		// The Service Worker opens the push's link naming the notification.
		await page.goto(`/tickets?notification=${ID(1)}`)

		await expect(bellBadge(page)).toHaveText('2')
		expect(new URL(page.url()).search).toBe('')
		await page.getByTestId('notification-bell').click()
		await expect(page.getByTestId('notifications-unread')).toHaveCount(2)
	})

	test(`@spec ${CAPABILITY} "Read in the center"`, async ({ page }) => {
		await openAs(page, [lotteryLoss(1), lotteryLoss(2), lotteryLoss(3, true)])

		await page.goto('/notifications')
		await expect(bellBadge(page)).toHaveText('2')
		await items(page).first().click()

		await expect(page).toHaveURL(/\/tickets$/)
		await expect(bellBadge(page)).toHaveText('1')

		await page.getByTestId('notification-bell').click()
		await expect(page).toHaveURL(/\/notifications$/)
		await expect(items(page).first()).toHaveAttribute('data-read', 'true')
		await expect(page.getByTestId('notifications-unread')).toHaveCount(1)
	})

	test(`@spec ${SERVICE_WORKER} "Open a lottery loss notification"`, async ({
		page,
	}) => {
		const stored = [{ ...lotteryLoss(1), url: `/concerts/${ID(9)}` }]
		await openAs(page, stored)

		await page.goto(`${stored[0].url}?notification=${ID(1)}`)

		await expect(page).toHaveURL(new RegExp(`/concerts/${ID(9)}$`))
		await expect.poll(() => stored[0].read).toBe(true)
		await page.goto('/notifications')
		await expect(items(page).first()).toHaveAttribute('data-read', 'true')
	})

	test(`@spec ${SERVICE_WORKER} "Marking fails"`, async ({ page }) => {
		const stored = [{ ...lotteryLoss(1), url: `/concerts/${ID(9)}` }]
		await openAs(page, stored, { markingFails: true })
		const refused = page.waitForResponse((r) =>
			r.url().includes('NotificationService/MarkRead'),
		)

		await page.goto(`${stored[0].url}?notification=${ID(1)}`)
		expect((await refused).status()).toBe(503)

		await expect(page).toHaveURL(new RegExp(`/concerts/${ID(9)}$`))
		await page.goto('/notifications')
		await expect(page.getByTestId('notifications-unread')).toHaveCount(1)
	})

	test(`@spec ${ROUTE} "Marking read fails" the opened event is sent once all the same`, async ({
		page,
	}) => {
		const events = await recordPostHog(page)
		await enableAnalytics(page)
		await openAs(page, [{ ...lotteryLoss(1), type: 'NEW_CONCERTS' }], {
			markingFails: true,
		})
		await page.goto('/notifications')
		const refused = page.waitForResponse((r) =>
			r.url().includes('NotificationService/MarkRead'),
		)

		await items(page).first().click()
		expect((await refused).status()).toBe(503)

		await expect
			.poll(
				() => named(events, 'notification.opened').map((e) => e.properties),
				{ timeout: 20_000 },
			)
			.toEqual([
				expect.objectContaining({
					notification_id: ID(1),
					type: 'new_concerts',
					path: '/tickets',
					source: 'notification_center',
				}),
			])
	})

	test('a guest sees no bell and is sent to the welcome page', async ({
		page,
	}) => {
		await mockFanRpc(page)

		await page.goto('/notifications')

		await page.waitForURL((url) => url.pathname === '/welcome')
		await expect(page.getByTestId('notification-bell')).toHaveCount(0)
		await expect(
			page.getByText('Sign in to see your notifications.'),
		).toBeVisible()
	})
})

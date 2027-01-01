import type { Locator } from '@playwright/test'

import { mockIdentityProvider } from '../support/fan-auth'
import { box, seedSignedInFan } from '../support/fan-shell'
import { expect, test } from '../support/test'

/**
 * The rows a screen shows while it loads stand between the same edges as the
 * cards that replace them, and start where the first of them starts: the page
 * gives the gutter, and the rows add none of their own.
 */

const CONCERT = '00000000-0000-4000-8000-000000000001'

/** A screen, the read it waits for, what it answers, and a card it then shows. */
const SCREENS = [
	{
		path: '/tickets',
		read: 'TicketService/List',
		answer: { tickets: [] },
		card: 'tickets-route .tickets-panel',
	},
	{
		path: `/concerts/${CONCERT}/lottery-entries`,
		read: 'TicketSaleService/ListByEvent',
		answer: {},
		card: 'lottery-entries-route .lottery-entry-status-panel',
	},
	{
		path: '/notifications',
		read: 'NotificationService/List',
		answer: {
			notifications: [
				{
					id: { value: '019a0000-0000-7000-8000-000000000001' },
					type: 'NOTIFICATION_TYPE_LOTTERY_LOSS',
					title: 'ヨルシカ',
					body: { headline: '抽選は落選となりました。' },
					link: '/tickets',
					createTime: new Date().toISOString(),
				},
			],
		},
		card: '[data-testid="notifications-item"]',
	},
]

const edges = async (locator: Locator) => {
	const { x, y, width } = await box(locator)
	return { x, y, width }
}

// A phone, and a PC wider than the page's content.
for (const viewport of [
	{ width: 390, height: 844 },
	{ width: 1280, height: 900 },
]) {
	test.describe(`at ${viewport.width}px`, () => {
		test.use({ viewport })

		for (const { path, read, answer, card } of SCREENS) {
			test(`the loading rows of ${path} line up with its cards`, async ({
				page,
			}) => {
				const loaded = Promise.withResolvers<void>()
				await seedSignedInFan(page, undefined, {
					[read]: async () => {
						await loaded.promise
						return { body: answer }
					},
				})
				await mockIdentityProvider(page)

				await page.goto(path)
				const row = page.locator('au-viewport .skeleton-row').first()
				await expect(row).toBeVisible({ timeout: 30_000 })
				const loading = await edges(row)
				loaded.resolve()

				await expect
					.poll(() => edges(page.locator(card).first()))
					.toEqual(loading)
			})
		}
	})
}

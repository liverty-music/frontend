import type { Locator } from '@playwright/test'

import { mockIdentityProvider } from '../support/fan-auth'
import { box, seedSignedInFan } from '../support/fan-shell'
import { expect, test } from '../support/test'

/**
 * The order screen's loading placeholders stand where the cards that replace
 * them stand, with the same edges.
 */

const ORDER = '00000000-0000-4000-8000-000000000001'
const EVENT = '00000000-0000-4000-8000-000000000002'

const edges = async (locator: Locator) => {
	const { x, width } = await box(locator)
	return { x, width }
}

// A phone, and a PC wider than the page's content.
for (const viewport of [
	{ width: 390, height: 844 },
	{ width: 1280, height: 900 },
]) {
	test.describe(`at ${viewport.width}px`, () => {
		test.use({ viewport })

		test('the Event placeholder lines up with the cards', async ({ page }) => {
			await seedSignedInFan(page, undefined, {
				'OrderService/Get': {
					order: {
						id: { value: ORDER },
						status: 'ORDER_STATUS_PAID',
						amount: '16000',
						currency: 'JPY',
					},
				},
				'TicketService/List': {
					tickets: [
						{
							id: { value: '00000000-0000-4000-8000-000000000003' },
							orderId: { value: ORDER },
							eventId: { value: EVENT },
							status: 'TICKET_STATUS_ISSUED',
						},
					],
				},
			})
			await mockIdentityProvider(page)
			await page.route('**/*ConcertService/Get', () => {})

			await page.goto(`/orders/${ORDER}`)

			const placeholder = page
				.getByTestId('order-event-loading')
				.locator('.skeleton-row')
			await expect(placeholder).toBeVisible({ timeout: 30_000 })
			const card = page.locator('order-route .order-panel').first()
			await expect.poll(() => edges(placeholder)).toEqual(await edges(card))
		})

		test("the screen's placeholder lines up with the cards", async ({
			page,
		}) => {
			await seedSignedInFan(page, undefined, {
				'OrderService/Get': {
					order: { id: { value: ORDER }, status: 'ORDER_STATUS_PAID' },
				},
				'TicketService/List': { tickets: [] },
			})
			await mockIdentityProvider(page)
			const read = Promise.withResolvers<void>()
			await page.route('**/*OrderService/Get', async (route) => {
				await read.promise
				await route.fallback()
			})

			await page.goto(`/orders/${ORDER}`)
			const placeholder = page.locator('order-route .skeleton-row')
			await expect(placeholder).toBeVisible({ timeout: 30_000 })
			const loading = await edges(placeholder)
			read.resolve()

			const card = page.locator('order-route .order-panel').first()
			await expect.poll(() => edges(card)).toEqual(loading)
		})
	})
}

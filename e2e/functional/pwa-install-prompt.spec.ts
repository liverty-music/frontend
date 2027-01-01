import { fakeId } from '../support/fake-id'
import { openShell, seedSignedInFan } from '../support/fan-shell'
import { expect, type Page, test } from '../support/test'

// The install offers of a signed-in fan on a browser that can install the app
// (OpenSpec global/home-screen-install): the prompt card on My Artists, the
// browser's own dialog behind its action, and the 開演準備 guide when the
// browser has not offered one.

const card = (page: Page) => page.locator('.prompt-card[data-kind="install"]')

/** A fan who follows one artist, so My Artists lists it under the card. */
const FOLLOWS = {
	'FollowService/List': {
		artists: [
			{
				artist: {
					id: { value: fakeId('pwa-install-artist') },
					name: { value: 'Artist A' },
				},
				hype: 'HYPE_TYPE_NEARBY',
			},
		],
	},
}

/** Fire `beforeinstallprompt` the way Chromium does once it deems the app installable. */
async function offerInstallPrompt(
	page: Page,
	outcome: 'accepted' | 'dismissed',
) {
	await page.evaluate((choice) => {
		const w = window as unknown as { __pwaPromptCalled: boolean }
		w.__pwaPromptCalled = false
		const event = new Event('beforeinstallprompt', { cancelable: true })
		Object.assign(event, {
			prompt: () => {
				w.__pwaPromptCalled = true
				return Promise.resolve()
			},
			userChoice: Promise.resolve({ outcome: choice }),
		})
		window.dispatchEvent(event)
	}, outcome)
}

test.describe('PWA install offers', () => {
	test('shows the install card to a signed-in fan who has not installed', async ({
		page,
	}) => {
		await seedSignedInFan(page, { installOffer: true }, FOLLOWS)
		await openShell(page, '/my-artists')

		await expect(card(page)).toBeVisible({ timeout: 10_000 })
	})

	test('shows no install card once the app is installed', async ({ page }) => {
		await seedSignedInFan(page, {}, FOLLOWS)
		await openShell(page, '/my-artists')

		await expect(page.locator('.artist-row')).toHaveCount(1)
		await expect(card(page)).toHaveCount(0)
	})

	test('closing the card hides it and keeps it closed', async ({ page }) => {
		await seedSignedInFan(page, { installOffer: true }, FOLLOWS)
		await openShell(page, '/my-artists')
		await expect(card(page)).toBeVisible({ timeout: 10_000 })

		await page.getByTestId('prompt-card-close').click()
		await expect(card(page)).toHaveCount(0)

		const closed = await page.evaluate(() =>
			localStorage.getItem('promptCards.closed'),
		)
		expect(closed).toContain('install')
	})

	test('the card action opens the browser install dialog', async ({ page }) => {
		await seedSignedInFan(page, { installOffer: true }, FOLLOWS)
		await openShell(page, '/my-artists')
		await expect(card(page)).toBeVisible({ timeout: 10_000 })
		await offerInstallPrompt(page, 'accepted')

		await page.getByTestId('prompt-card-action').click()

		await expect
			.poll(() =>
				page.evaluate(
					() =>
						(window as unknown as { __pwaPromptCalled: boolean })
							.__pwaPromptCalled,
				),
			)
			.toBe(true)
	})

	test('the card action opens the 開演準備 guide without a browser dialog', async ({
		page,
	}) => {
		await seedSignedInFan(page, { installOffer: true }, FOLLOWS)
		await openShell(page, '/my-artists')
		await expect(card(page)).toBeVisible({ timeout: 10_000 })

		await page.getByTestId('prompt-card-action').click()

		await expect(page.getByTestId('stage-setup-guide')).toBeVisible()
		await expect(page.getByTestId('stage-setup-counter')).toContainText('1/3')
	})
})

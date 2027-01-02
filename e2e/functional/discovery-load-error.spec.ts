import { fakeId } from '../support/fake-id'
import { callsOf, connectError, mockFanRpc } from '../support/fan-auth'
import { expect, test } from '../support/test'

/**
 * Discovery when its artists cannot be loaded, in the running app: the page
 * error lies over a canvas, so only a browser tells whether it can be seen and
 * its button pressed.
 */

// The first page load compiles the app on the dev server; allow for it.
test.describe.configure({ timeout: 90_000 })

const UI = 'components/infrastructure/fan/web/global/ui-primitives'

for (const viewport of [
	{ width: 375, height: 667 },
	{ width: 1280, height: 800 },
]) {
	test(`@spec ${UI} "A screen that fails to load" (Discovery, ${viewport.width}px)`, async ({
		page,
	}) => {
		await page.setViewportSize(viewport)
		await page.addInitScript(() => {
			localStorage.setItem('onboardingComplete', 'true')
			localStorage.setItem('onboarding.celebrationShown', '1')
			localStorage.setItem('pwa.installed', 'true')
			localStorage.setItem('language', 'en')
			localStorage.setItem('guest.home', 'JP-13')
		})
		let serverUp = false
		const calls = await mockFanRpc(page, {
			'ArtistService/ListTop': () =>
				serverUp
					? {
							body: {
								artists: [
									{
										id: { value: fakeId('top-0') },
										name: { value: 'Vaundy' },
										mbid: { value: '' },
									},
								],
							},
						}
					: connectError('internal', 500),
			'ArtistService/ListSimilar': { artists: [] },
		})
		await page.goto('/discovery')

		const error = page.getByTestId('discovery-load-error')
		const alert = error.getByRole('alert')
		await expect(alert).toContainText('Something is wrong on our side', {
			timeout: 60_000,
		})
		// In the middle of the bubble field.
		const field = await page.locator('.bubble-area').boundingBox()
		const box = await error.locator('.page-error').boundingBox()
		if (!field || !box) throw new Error('the page error is not laid out')
		expect(box.x + box.width / 2).toBeCloseTo(field.x + field.width / 2, 0)
		expect(box.y + box.height / 2).toBeCloseTo(field.y + field.height / 2, 0)

		serverUp = true
		const before = callsOf(calls, 'ArtistService/ListTop').length
		await error.getByRole('button').click()

		await expect(
			page.locator('artist-bubbles button').filter({ hasText: 'Vaundy' }),
		).toBeAttached()
		await expect(error).toHaveCount(0)
		expect(callsOf(calls, 'ArtistService/ListTop').length).toBe(before + 1)
	})
}

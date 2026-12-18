import { fakeId } from '../support/fake-id'
import { expect, type Page, test } from '../support/test'

/**
 * A finger tap on a bubble at the follow limit. Only a touch screen shows the
 * defect this guards against: the browser sends a `click` after the finger
 * lifts, to whatever is under it then — the sheet the tap just opened.
 */

// The first page load compiles the app on the dev server; allow for it.
test.describe.configure({ timeout: 90_000 })
test.use({ viewport: { width: 375, height: 812 }, hasTouch: true })

const CAPABILITY = 'components/infrastructure/fan/web/route/discovery'

/** A guest at the limit of 30 follows. */
const FOLLOWED = Array.from({ length: 30 }, (_, i) => ({
	artist: { id: fakeId(`followed-${i}`), name: `FOLLOWED ${i}`, mbid: '' },
	hype: 'nearby',
	hypeSetBy: 'default',
}))

async function openDiscovery(page: Page): Promise<void> {
	await page.addInitScript((follows) => {
		localStorage.setItem('onboardingComplete', 'true')
		localStorage.setItem('onboarding.celebrationShown', '1')
		localStorage.setItem('pwa.installed', 'true')
		localStorage.setItem('language', 'ja')
		localStorage.setItem('guest.home', 'JP-13')
		localStorage.setItem('guest.followedArtists', JSON.stringify(follows))
	}, FOLLOWED)
	await page.route('**/liverty_music.rpc.**', (route) => {
		const url = route.request().url()
		const artists = Array.from({ length: 50 }, (_, i) => ({
			id: { value: fakeId(`top-${i}`) },
			name: { value: `TOP ${i}` },
			mbid: { value: '' },
		}))
		return route.fulfill({
			status: 200,
			contentType: 'application/json',
			body: JSON.stringify(url.includes('ListTop') ? { artists } : {}),
		})
	})
	await page.goto('/discovery')
	await page.locator('discovery-route').waitFor({ timeout: 60_000 })
}

/**
 * Tap points down the upper half of the field, above where the sheet will
 * stand, until one hits a bubble and opens the sheet.
 */
async function tapABubble(page: Page): Promise<void> {
	const sheet = page.locator('follow-limit-sheet dialog')
	const field = await page.locator('artist-bubbles canvas').boundingBox()
	if (!field) throw new Error('the bubble field is not on screen')
	await expect(async () => {
		for (let y = 60; y < field.height / 2; y += 40) {
			for (let x = 30; x < field.width - 20; x += 50) {
				if (await sheet.isVisible()) return
				await page.touchscreen.tap(field.x + x, field.y + y)
				// A refusal that comes before the sheet's module has loaded opens the
				// sheet a moment later: give it that moment, or the next tap lands on
				// the sheet's backdrop and closes it.
				const opened = await sheet
					.waitFor({ state: 'visible', timeout: 500 })
					.then(() => true)
					.catch(() => false)
				if (opened) return
			}
		}
		expect(await sheet.isVisible()).toBe(true)
	}).toPass({ timeout: 30_000 })
}

test(`@spec ${CAPABILITY} "Guest at 30 taps a bubble"`, async ({ page }) => {
	await openDiscovery(page)
	await tapABubble(page)

	// An open sheet makes the page behind it inert, and lifts that the moment a
	// close starts: a click that followed the finger would have lifted it.
	await expect(page.locator('au-viewport').first()).toHaveJSProperty(
		'inert',
		true,
	)
	await expect(page.getByTestId('follow-limit-sign-up')).toBeInViewport({
		ratio: 1,
	})
})

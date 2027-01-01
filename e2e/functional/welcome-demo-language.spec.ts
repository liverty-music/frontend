import { expect, test } from '../support/test'
import { welcomePreviewBody } from '../support/welcome-preview'

/**
 * Welcome's demo timetable is on the screen that holds the language picker:
 * its dates and area names are written in the chosen language, and again on a
 * switch, without a reload.
 */

test.use({ viewport: { width: 390, height: 844 }, locale: 'ja-JP' })

const JA_DAY = /^\s*\d{1,2}月\d{1,2}日\([日月火水木金土]\)\s*$/
const JA_MONTH = /^\s*\d{4}年\d{1,2}月\s*$/
const EN_DAY = /^\s*(Sun|Mon|Tue|Wed|Thu|Fri|Sat), [A-Z][a-z]{2} \d{1,2}\s*$/
const EN_MONTH = /^\s*[A-Z][a-z]+ \d{4}\s*$/

test('@spec components/infrastructure/fan/web/global/i18n "Date formatting follows active locale"', async ({
	page,
}) => {
	// Reduced motion shows the demo's timetable at once, without its steps.
	await page.emulateMedia({ reducedMotion: 'reduce' })
	await page.route('**/liverty_music.rpc.**', (route) =>
		route.fulfill({
			contentType: 'application/json',
			body: route.request().url().includes('ListByArtists')
				? welcomePreviewBody()
				: '{}',
		}),
	)
	await page.goto('/welcome')

	// The demo starts when it is first scrolled into view.
	await page.getByTestId('welcome-demo').scrollIntoViewIfNeeded()
	const preview = page.getByTestId('welcome-preview')
	const day = preview.locator('.date-separator time').first()
	const month = preview.locator('.month-separator').first()
	await expect(day).toHaveText(JA_DAY)
	await expect(month).toHaveText(JA_MONTH)
	await expect(preview.getByText('東京都').first()).toBeVisible()

	// The picker is on Screen 1, above the demo.
	// The wheel turns beside the timetable, which scrolls by itself.
	await page.mouse.move(4, 300)
	await page.mouse.wheel(0, -700)
	await expect(page.locator('welcome-hero:not([inert])')).toBeAttached()
	// The picker's label covers its text, so the tap lands on the label.
	await page.locator('welcome-language-picker label').last().click()

	await expect(day).toHaveText(EN_DAY)
	await expect(month).toHaveText(EN_MONTH)
	await expect(preview.getByText('Tokyo').first()).toBeVisible()
	await expect(preview.getByText('東京都')).toHaveCount(0)
})

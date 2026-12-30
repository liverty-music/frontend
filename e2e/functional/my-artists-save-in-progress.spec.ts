import { fakeId } from '../support/fake-id'
import {
	callsOf,
	connectError,
	FAN_EMAIL,
	FAN_SUB,
	mockFanRpc,
	seedSignedIn,
} from '../support/fan-auth'
import { expect, type Page, test } from '../support/test'

/**
 * My Artists of a signed-in fan while a choice is still being saved. The
 * backend is a mock that answers `FollowService/List` with what it has saved.
 */

// The first page load compiles the app on the dev server; allow for it.
test.describe.configure({ timeout: 90_000 })
test.use({ viewport: { width: 375, height: 812 }, locale: 'ja-JP' })

const ARTIST = { id: fakeId('saving-artist'), name: 'ヨルシカ' }

const level = (page: Page) =>
	page.locator('.artist-row .hype-dot[data-active="true"]')

test('@spec stories/set-hype-for-an-artist "My Artists reopened while a level is being saved"', async ({
	page,
}) => {
	await page.addInitScript(seedSignedIn, { sub: FAN_SUB, email: FAN_EMAIL })
	await page.addInitScript(() => {
		localStorage.setItem('onboardingComplete', 'true')
		localStorage.setItem('onboarding.celebrationShown', '1')
		localStorage.setItem('onboarding.helpSeen:my-artists', '1')
		localStorage.setItem('onboarding.helpSeen:timetable', '1')
		localStorage.setItem('pwa.installed', 'true')
		localStorage.setItem('ui.notificationPromptDismissed', 'true')
		localStorage.setItem('language', 'ja')
	})
	const saved = { hype: 'HYPE_TYPE_HOME' }
	const secondAttempt = Promise.withResolvers<void>()
	let attempts = 0
	const calls = await mockFanRpc(page, {
		'UserService/Get': {
			user: {
				id: { value: FAN_SUB },
				email: { value: FAN_EMAIL },
				preferredLanguage: 'ja',
				home: { countryCode: 'JP', level1: 'JP-13' },
			},
		},
		'FollowService/List': () => ({
			body: {
				artists: [
					{
						artist: { id: { value: ARTIST.id }, name: { value: ARTIST.name } },
						hype: saved.hype,
					},
				],
			},
		}),
		'FollowService/SetHype': async (body) => {
			attempts++
			if (attempts === 1) return connectError('internal', 500)
			await secondAttempt.promise
			saved.hype = body.hype as string
			return { body: {} }
		},
	})
	await page.goto('/my-artists')
	await expect(level(page)).toHaveAttribute('data-level', 'home', {
		timeout: 30_000,
	})

	await page.locator('.artist-row .hype-label').nth(3).click()
	await expect.poll(() => attempts, { timeout: 15_000 }).toBe(2)

	// The screen is opened again; the list it reads still says Home.
	const nav = page.locator('bottom-nav-bar')
	await nav.locator('a[href*="timetable"]').click()
	await expect(page).toHaveURL(/\/timetable/)
	await expect(level(page)).toHaveCount(0)
	const reads = callsOf(calls, 'FollowService/List').length
	await nav.locator('a[href*="my-artists"]').click()
	await expect
		.poll(() => callsOf(calls, 'FollowService/List').length)
		.toBeGreaterThan(reads)
	await expect(page.locator('.artist-row')).toHaveCount(1)
	await expect(level(page)).toHaveAttribute('data-level', 'away')

	secondAttempt.resolve()
	await expect.poll(() => saved.hype).toBe('HYPE_TYPE_AWAY')
	await expect(level(page)).toHaveAttribute('data-level', 'away')
	// The one message says what Away pushes; none says that the change failed.
	await expect(page.locator('.snack-item')).toHaveText(/全ての新着ライブ/)
	expect(attempts).toBe(2)
})

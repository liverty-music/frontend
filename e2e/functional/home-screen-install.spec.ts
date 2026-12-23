import { devices } from '@playwright/test'

import { OIDC_AUTHORITY } from '../support/auth-mocks'
import { fakeId } from '../support/fake-id'
import {
	FAN_EMAIL,
	FAN_SUB,
	mockFanRpc,
	mockIdentityProvider,
	seedSignedIn,
} from '../support/fan-auth'
import { fab, openShell, tapTab } from '../support/fan-shell'
import { enableAnalytics, named, recordPostHog } from '../support/posthog'
import { expect, type Page, test } from '../support/test'

/**
 * Who is offered installing and what an offer does, walked through the whole
 * app on Chrome for Android (OpenSpec global/home-screen-install). The browser's
 * install dialog is its own chrome: a dispatched `beforeinstallprompt` stands
 * in for it, and a call of its `prompt()` is the dialog opening.
 */

const INSTALL =
	'@spec components/infrastructure/fan/web/global/home-screen-install'
const APP_SHELL = '@spec components/infrastructure/fan/web/global/app-shell'

const pixel = devices['Pixel 7']

// The first page load compiles the app on the dev server; allow for it.
test.describe.configure({ timeout: 90_000 })
test.use({
	userAgent: pixel.userAgent,
	viewport: pixel.viewport,
	deviceScaleFactor: pixel.deviceScaleFactor,
	isMobile: pixel.isMobile,
	hasTouch: pixel.hasTouch,
	locale: 'ja-JP',
})

const A = { id: fakeId('install-artist-a'), name: 'Artist A', mbid: '' }

const card = (page: Page) => page.locator('.prompt-card[data-kind="install"]')
const menuItem = (page: Page) =>
	page.locator('action-menu .fab-item[data-action-id="add-to-home-screen"]')
const settingsRow = (page: Page) =>
	page.getByTestId('settings-add-to-home-screen')

/**
 * A device whose fan has an area and no dialog in the way. Seeded once per tab
 * and never over `pwa.installed`, so what the app records there outlives a
 * reload and a later session.
 */
async function seedDevice(
	page: Page,
	{ signedIn = true, onboarded = true } = {},
): Promise<void> {
	if (signedIn) {
		await page
			.context()
			.addInitScript(seedSignedIn, { sub: FAN_SUB, email: FAN_EMAIL })
	}
	await page.context().addInitScript(
		({ onboarded, artist }) => {
			if (localStorage.getItem('__e2e_seeded')) return
			localStorage.setItem('__e2e_seeded', '1')
			if (onboarded) localStorage.setItem('onboardingComplete', 'true')
			localStorage.setItem('onboarding.celebrationShown', '1')
			localStorage.setItem('onboarding.helpSeen:timetable', '1')
			localStorage.setItem('onboarding.helpSeen:my-artists', '1')
			localStorage.setItem('guest.home', 'JP-13')
			localStorage.setItem(
				'guest.followedArtists',
				JSON.stringify(artist ? [{ artist, hype: 'nearby' }] : []),
			)
		},
		{ onboarded, artist: signedIn ? null : A },
	)
}

async function mockBackend(page: Page, follows = 1): Promise<void> {
	await mockFanRpc(page, {
		'UserService/Get': {
			user: {
				id: { value: FAN_SUB },
				email: { value: FAN_EMAIL },
				home: { countryCode: 'JP', level1: 'JP-13' },
			},
		},
		'FollowService/List': {
			artists: Array.from({ length: follows }, (_, i) => ({
				artist: {
					id: { value: fakeId(`install-follow-${i}`) },
					name: { value: `Artist ${i}` },
				},
				hype: 'HYPE_TYPE_NEARBY',
			})),
		},
	})
}

/** Fire `beforeinstallprompt` the way Chromium does once it can install the app. */
async function offerInstallPrompt(page: Page): Promise<void> {
	await page.evaluate(() => {
		const w = window as unknown as { __installDialogs: number }
		w.__installDialogs = 0
		const event = new Event('beforeinstallprompt', { cancelable: true })
		Object.assign(event, {
			prompt: () => {
				w.__installDialogs += 1
				return Promise.resolve()
			},
			userChoice: Promise.resolve({ outcome: 'accepted' }),
		})
		window.dispatchEvent(event)
	})
}

/** How many times the browser's install dialog has been opened. */
const installDialogs = (page: Page) => () =>
	page.evaluate(
		() => (window as unknown as { __installDialogs: number }).__installDialogs,
	)

/** The app's manifest, as the document links it. */
async function manifest(page: Page) {
	const href = await page
		.locator('link[rel="manifest"]')
		.first()
		.getAttribute('href')
	const response = await page.request.get(new URL(href ?? '', page.url()).href)
	return (await response.json()) as {
		description: string
		screenshots: { src: string }[]
	}
}

/** Open the action menu of a tab page and wait for its last item, Settings. */
async function openActionMenu(page: Page): Promise<void> {
	await fab(page).click()
	await expect(
		page.locator('action-menu .fab-item[data-action-id="settings"]'),
	).toBeVisible()
}

test(`${INSTALL} "Signed-in fan on Chrome for Android"; ${APP_SHELL} "Installing from the install card on an Android phone"`, async ({
	page,
}) => {
	await seedDevice(page)
	await mockBackend(page)
	await openShell(page, '/timetable')
	expect(await page.evaluate(() => navigator.userAgent)).toContain('Android')
	await expect(card(page)).toBeVisible({ timeout: 30_000 })
	await offerInstallPrompt(page)

	await page.getByTestId('prompt-card-action').click()

	await expect.poll(installDialogs(page)).toBe(1)
	// What the browser's dialog shows, it reads from the manifest the page links.
	const shown = await manifest(page)
	expect(shown.screenshots.map((s) => s.src)).toEqual([
		'/install-screenshots/1-discovery.png',
		'/install-screenshots/2-timetable.png',
		'/install-screenshots/3-notifications.png',
	])
	expect(shown.description).toMatch(
		/^ホーム画面からワンタップで、好きなアーティストの新着ライブをすぐチェック。/,
	)
})

test(`${INSTALL} "Guest"`, async ({ page }) => {
	await seedDevice(page, { signedIn: false })
	await mockBackend(page)
	await openShell(page, '/timetable')
	await offerInstallPrompt(page)

	// The card's place asks a guest to sign up instead.
	await expect(page.locator('.prompt-card[data-kind="sign_up"]')).toBeVisible({
		timeout: 30_000,
	})
	await expect(card(page)).toHaveCount(0)
	await openActionMenu(page)
	await expect(menuItem(page)).toHaveCount(0)
	await fab(page).click()

	await tapTab(page, 'my-artists')
	await expect(page.locator('.prompt-card[data-kind="sign_up"]')).toBeVisible()
	await expect(card(page)).toHaveCount(0)

	await openActionMenu(page)
	await page.locator('action-menu .fab-item[data-action-id="settings"]').click()
	await expect(page.locator('settings-route')).toBeVisible()
	await expect(page.locator('.settings-list-item').first()).toBeVisible()
	await expect(settingsRow(page)).toHaveCount(0)
})

test(`${INSTALL} "Onboarding completes in the session"`, async ({ page }) => {
	await seedDevice(page, { onboarded: false })
	// Five follows make the timetable ready, so its tab opens it.
	await mockBackend(page, 5)
	await openShell(page, '/my-artists')
	await expect(page.locator('[data-artist-rows] .artist-row')).toHaveCount(5, {
		timeout: 30_000,
	})
	await offerInstallPrompt(page)
	await expect(card(page)).toHaveCount(0)
	await openActionMenu(page)
	await expect(menuItem(page)).toHaveCount(0)
	await fab(page).click()
	// A reload would drop this mark.
	await page.evaluate(() => {
		;(window as unknown as { __sameDocument: boolean }).__sameDocument = true
	})

	// The first arrival on the Timetable with a follow completes onboarding.
	await tapTab(page, 'timetable')

	await expect(card(page)).toBeVisible({ timeout: 30_000 })
	await openActionMenu(page)
	await expect(menuItem(page)).toBeVisible()
	expect(
		await page.evaluate(
			() => (window as unknown as { __sameDocument: boolean }).__sameDocument,
		),
	).toBe(true)
})

test(`${INSTALL} "Opened from the home screen"`, async ({ page }) => {
	await page.context().addInitScript(() => {
		// The launch from the icon runs in the standalone display mode.
		const matchMedia = window.matchMedia.bind(window)
		window.matchMedia = (query: string) =>
			query === '(display-mode: standalone)'
				? matchMedia('all')
				: matchMedia(query)
		localStorage.setItem('pwa.launchCelebrated', 'true')
	})
	await seedDevice(page)
	await mockBackend(page)
	await openShell(page, '/timetable')
	await offerInstallPrompt(page)
	await expect(page.locator('[data-testid="concert-scroll"]')).toBeVisible({
		timeout: 30_000,
	})

	await expect(card(page)).toHaveCount(0)
	await openActionMenu(page)
	await expect(menuItem(page)).toHaveCount(0)
	await page.locator('action-menu .fab-item[data-action-id="settings"]').click()
	await expect(page.locator('.settings-list-item').first()).toBeVisible()
	await expect(settingsRow(page)).toHaveCount(0)
})

test(`${INSTALL} "Installed through the browser dialog"`, async ({ page }) => {
	await seedDevice(page)
	await mockBackend(page)
	await openShell(page, '/timetable')
	await expect(card(page)).toBeVisible({ timeout: 30_000 })
	await openActionMenu(page)
	await expect(menuItem(page)).toBeVisible()
	await page.locator('action-menu .fab-item[data-action-id="settings"]').click()
	await expect(settingsRow(page)).toBeVisible()
	await offerInstallPrompt(page)

	await settingsRow(page).click()
	await expect.poll(installDialogs(page)).toBe(1)
	// Chromium reports the install once the fan accepts its dialog.
	await page.evaluate(() => window.dispatchEvent(new Event('appinstalled')))

	await expect(settingsRow(page)).toHaveCount(0)
	await tapTab(page, 'timetable')
	await expect(page.locator('[data-testid="concert-scroll"]')).toBeVisible()
	await expect(card(page)).toHaveCount(0)
	await openActionMenu(page)
	await expect(menuItem(page)).toHaveCount(0)

	// A later session, in a new tab of the same browser.
	const later = await page.context().newPage()
	await page.close()
	await mockBackend(later)
	await openShell(later, '/timetable')
	await offerInstallPrompt(later)
	await expect(later.locator('[data-testid="concert-scroll"]')).toBeVisible({
		timeout: 30_000,
	})
	await expect(card(later)).toHaveCount(0)
	await openActionMenu(later)
	await expect(menuItem(later)).toHaveCount(0)
	await later
		.locator('action-menu .fab-item[data-action-id="settings"]')
		.click()
	await expect(later.locator('.settings-list-item').first()).toBeVisible()
	await expect(settingsRow(later)).toHaveCount(0)
})

test(`${INSTALL} "Install from the action menu"`, async ({ page }) => {
	await seedDevice(page)
	await mockBackend(page)
	await enableAnalytics(page)
	const events = await recordPostHog(page)
	await openShell(page, '/timetable')
	await expect(card(page)).toBeVisible({ timeout: 30_000 })
	await offerInstallPrompt(page)

	await openActionMenu(page)
	await menuItem(page).click()
	await expect.poll(installDialogs(page)).toBe(1)
	await page.evaluate(() => window.dispatchEvent(new Event('appinstalled')))

	await expect
		.poll(() => named(events, 'pwa.installed'), { timeout: 20_000 })
		.toHaveLength(1)
	const answers = named(events, 'pwa.install.answered')
	expect(answers).toHaveLength(1)
	expect(answers[0].properties).toMatchObject({
		answer: 'accepted',
		placement: 'action_menu',
	})
})

test(`${INSTALL} "Listener registered before auth-callback navigation"; ${INSTALL} "Install row shows native button when prompt captured during auth-callback"`, async ({
	page,
	context,
}) => {
	// With notifications already allowed the dialog's only step is installing.
	await context.grantPermissions(['notifications'])
	await seedDevice(page, { signedIn: false })
	await mockFanRpc(page, {
		'UserService/Create': {
			user: {
				id: { value: FAN_SUB },
				email: { value: FAN_EMAIL },
				home: { countryCode: 'JP', level1: 'JP-13' },
			},
		},
		'UserService/Get': (_body) => ({
			status: 404,
			body: { code: 'not_found', message: 'not_found' },
		}),
	})
	await mockIdentityProvider(page)
	// The sign-in callback waits for its token, so it is still loading.
	let releaseToken: () => void = () => {}
	const token = new Promise<void>((resolve) => {
		releaseToken = resolve
	})
	let askedForToken = false
	await page.route(`${OIDC_AUTHORITY}/oauth/v2/token`, async (route) => {
		askedForToken = true
		await token
		await route.fallback()
	})
	await page.goto('/my-artists')
	await page
		.locator('.prompt-card[data-kind="sign_up"] .prompt-card-action')
		.click({ timeout: 30_000 })
	await expect.poll(() => askedForToken, { timeout: 30_000 }).toBe(true)
	expect(new URL(page.url()).pathname).toBe('/auth/callback')

	await offerInstallPrompt(page)
	releaseToken()

	await expect(page).toHaveURL(/\/timetable/, { timeout: 30_000 })
	// The welcome celebration closes into the post-signup dialog.
	await page.getByText('ようこそ！ もうライブは見逃さない').click()
	const install = page.locator('.post-signup-step[data-step="install"]')
	await expect(install).toBeVisible({ timeout: 30_000 })
	await install.getByRole('button', { name: 'ホーム画面に置く' }).click()
	await expect.poll(installDialogs(page)).toBe(1)
	await expect(page.getByTestId('stage-setup-guide')).toBeHidden()
})

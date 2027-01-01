import { OIDC_AUTHORITY } from '../support/auth-mocks'
import {
	callsOf,
	FAN_EMAIL,
	FAN_SUB,
	type FanRpcAnswer,
	mockFanRpc,
} from '../support/fan-auth'
import { box, openShell, seedSignedInFan, tapTab } from '../support/fan-shell'
import { enableAnalytics, recordPostHog } from '../support/posthog'
import {
	browserSubscribed,
	mockPushBrowser,
	PUSH_ENDPOINT,
} from '../support/push-mock'
import { expect, type Locator, type Page, test } from '../support/test'

// The first page load compiles the app on the dev server; allow for it.
test.describe.configure({ timeout: 60_000 })
test.use({ viewport: { width: 390, height: 844 }, locale: 'ja-JP' })

/**
 * The fan Settings page: the order of its sections, its rows, the consent
 * wording, the name on the tickets edited in a sheet, and the confirmations
 * before Sign Out and before a name change. The backend and the identity
 * provider are mocked.
 */

const SETTINGS = 'components/infrastructure/fan/web/route/settings'
const GUEST_STORY = 'stories/roam-app-as-guest'

const _SIGNED_IN_TITLES = [
	'アカウント',
	'チケットの名義',
	'通知とサウンド',
	'表示と操作',
	'サービス改善の協力',
	'このアプリについて',
]

const _sectionTitles = (page: Page) =>
	page.locator('settings-route .settings-section-title').allTextContents()

/** A signed-in fan whose saved User carries these ticket details. */
async function openAsFan(
	page: Page,
	details: { fullName?: string; phoneNumber?: string } = {},
	language: 'ja' | 'en' = 'ja',
	answers: Record<string, FanRpcAnswer> = {},
) {
	await seedSignedInFan(page, { language })
	const user = {
		id: { value: FAN_SUB },
		email: { value: FAN_EMAIL },
		preferredLanguage: language,
		home: { countryCode: 'JP', level1: 'JP-13' },
		...(details.fullName ? { fullName: { value: details.fullName } } : {}),
		...(details.phoneNumber
			? { phoneNumber: { value: details.phoneNumber } }
			: {}),
	}
	// Registered after the seed's mock, so it answers first.
	const calls = await mockFanRpc(page, {
		'UserService/Get': { user },
		'UserService/Update': (body) => {
			const wire = body as {
				fullName?: { value: string }
				phoneNumber?: { value: string }
			}
			return {
				body: {
					user: {
						...user,
						...(wire.fullName ? { fullName: wire.fullName } : {}),
						...(wire.phoneNumber ? { phoneNumber: wire.phoneNumber } : {}),
					},
				},
			}
		},
		...answers,
	})
	await openShell(page, '/settings')
	await expect(page.locator('settings-route')).toBeVisible()
	return calls
}

/** A guest past onboarding. */
async function openAsGuest(page: Page): Promise<void> {
	await page.addInitScript(() => {
		localStorage.setItem('onboardingComplete', 'true')
		localStorage.setItem('onboarding.celebrationShown', '1')
		localStorage.setItem('pwa.installed', 'true')
		localStorage.setItem('guest.home', 'JP-13')
		localStorage.setItem('language', 'ja')
	})
	await mockFanRpc(page)
	await openShell(page, '/settings')
	await expect(page.locator('settings-route')).toBeVisible()
}

/** The computed background colour of an element. */
const background = (el: Locator) =>
	el.evaluate((node) => getComputedStyle(node).backgroundColor)

/** Whether the centre of `selector` is topped by that element (nothing over it). */
async function onTop(page: Page, selector: string): Promise<boolean> {
	return page.locator(selector).evaluate((el) => {
		const r = el.getBoundingClientRect()
		const top = document.elementFromPoint(
			r.left + r.width / 2,
			r.top + r.height / 2,
		)
		return el.contains(top)
	})
}

test.describe('section order', () => {
	test(`@spec ${SETTINGS} "Guest sees a prominent sign-in hero at the top"`, async ({
		page,
	}) => {
		await openAsGuest(page)
		const hero = page.locator('settings-route .settings-guest-hero')
		const signIn = page.getByTestId('settings-sign-in')
		const signUp = page.getByTestId('settings-sign-up')
		// Above the preferences.
		const firstTitle = page.locator('settings-route .settings-section-title')
		expect((await box(hero)).y).toBeLessThan((await box(firstTitle.first())).y)
		// Brand-tinted, unlike the plain list cards, with a filled primary
		// action and an outlined secondary one.
		expect(await background(hero)).not.toBe(
			await background(page.locator('settings-route .settings-card').first()),
		)
		await expect(signIn).toHaveText('ログイン')
		await expect(signUp).toHaveText('新規登録')
		await expect(signUp).toHaveAttribute('data-variant', 'outlined')
		await expect(signIn).not.toHaveAttribute('data-variant', /./)
		expect(await background(signIn)).not.toBe(await background(signUp))
		// No account rows: no email address, badge or resend control.
		await expect(
			page.locator('settings-route section', {
				has: page.locator('h2', { hasText: 'アカウント' }),
			}),
		).toHaveCount(0)
		await expect(page.getByText(FAN_EMAIL)).toHaveCount(0)
	})

	for (const [testId, signUp] of [
		['settings-sign-in', false],
		['settings-sign-up', true],
	] as const) {
		test(`@spec ${SETTINGS} "Guest sees a prominent sign-in hero at the top" (${testId} starts the OIDC flow)`, async ({
			page,
		}) => {
			await openAsGuest(page)
			const authorize = page.waitForRequest((req) =>
				req.url().startsWith(`${OIDC_AUTHORITY}/oauth/v2/authorize`),
			)
			await page.route(`${OIDC_AUTHORITY}/oauth/v2/authorize**`, (route) =>
				route.fulfill({ status: 200, contentType: 'text/html', body: '' }),
			)
			await page.getByTestId(testId).click()
			const url = new URL((await authorize).url())
			// Only sign-up asks the identity provider for its sign-up form.
			expect(url.searchParams.get('prompt') === 'create').toBe(signUp)
		})
	}

	test(`@spec ${SETTINGS} "Settings opens at its first section"`, async ({
		page,
	}) => {
		await openAsFan(page)
		const header = await box(page.locator('page-header'))
		const title = page.locator('settings-route .settings-section-title').first()
		await expect(title).toHaveText('アカウント')
		const firstRow = page.locator('settings-route .settings-card').first()
		for (const el of [title, firstRow.locator('.list-row').first()]) {
			await expect(el).toBeInViewport()
			expect((await box(el)).y).toBeGreaterThanOrEqual(
				header.y + header.height - 1,
			)
		}
	})

	test(`@spec ${SETTINGS} "Authenticated user sees account controls and no guest hero"`, async ({
		page,
	}) => {
		await openAsFan(page)
		await expect(page.getByTestId('settings-sign-in')).toHaveCount(0)
		const account = page.locator('settings-route section').first()
		await expect(account.locator('h2')).toHaveText('アカウント')
		await expect(account).toContainText(FAN_EMAIL)
		await expect(page.getByTestId('settings-sign-out-group')).toBeVisible()
	})
})

test.describe('rows', () => {
	test(`@spec ${SETTINGS} "Legal links"`, async ({ page }) => {
		// @spec components/infrastructure/fan/web/route/legal "Consent notice and settings link to the in-app Privacy Policy"
		for (const [label, path] of [
			['利用規約', '/legal/terms'],
			['プライバシーポリシー', '/legal/privacy'],
			['ライセンスとクレジット', '/legal/licenses'],
		]) {
			await openAsGuest(page)
			await page
				.locator('settings-route .list-row', {
					hasText: label,
				})
				.click()
			await page.waitForURL((url) => url.pathname === path)
		}
	})
})

test.describe('image credit', () => {
	test(`@spec components/infrastructure/fan/web/global/legal-document "Reachable without signing in"`, async ({
		page,
	}) => {
		await openAsGuest(page)
		await page.goto('/legal/licenses')

		const credit = page.locator(
			'licenses-route section[aria-labelledby="image-credits-title"]',
		)
		await expect(credit).toBeVisible()
		await expect(credit.getByRole('heading')).toHaveText('画像提供')
		await expect(credit).toContainText('fanart.tv')
	})
})

test(`@spec components/infrastructure/fan/web/route/plan "Open from Settings"`, async ({
	page,
}) => {
	await openAsFan(page)
	await page.getByTestId('settings-plan').click()
	await page.waitForURL((url) => url.pathname === '/settings/plan')
	await expect(page.locator('plan-route')).toBeVisible({ timeout: 30_000 })
	await expect(page.getByTestId('plan-usage')).toBeVisible()
})

test.describe('consent wording', () => {
	const consent = (page: Page) =>
		page.locator('settings-route section[aria-labelledby="analytics-title"]')

	test(`@spec ${SETTINGS} "Both toggles default to on"`, async ({ page }) => {
		await openAsFan(page)
		const switches = consent(page).getByRole('switch')
		await expect(switches).toHaveCount(2)
		for (const s of await switches.all()) {
			await expect(s).toHaveAttribute('aria-checked', 'true')
		}
	})

	test(`@spec ${SETTINGS} "Settings opt-out persists for a purpose granted at signup"`, async ({
		page,
	}) => {
		// Both purposes are granted by default from sign-up on.
		await openAsFan(page)
		const analytics = () => consent(page).getByRole('switch').first()
		const replay = () => consent(page).getByRole('switch').nth(1)
		await expect(analytics()).toHaveAttribute('aria-checked', 'true')
		await analytics().click()
		await expect(analytics()).toHaveAttribute('aria-checked', 'false')

		// The withdrawal is persisted: a fresh load shows it.
		await page.reload()
		await expect(page.locator('settings-route')).toBeVisible()
		await expect(analytics()).toHaveAttribute('aria-checked', 'false')
		await expect(replay()).toHaveAttribute('aria-checked', 'true')
	})
})

test.describe('name on your tickets', () => {
	const row = (page: Page) => page.getByTestId('settings-personal-details-row')
	const dialog = (page: Page) =>
		page.getByRole('alertdialog', { name: '名義を変更しますか？' })

	test(`@spec ${SETTINGS} "Saving asks first"`, async ({ page }) => {
		const calls = await openAsFan(page, {
			fullName: '山田 花子',
			phoneNumber: '+819012345678',
		})
		await row(page).click()
		await page.getByTestId('settings-full-name').fill('山田 花')
		await page.getByTestId('settings-personal-details-save').click()

		await expect(dialog(page)).toBeVisible()
		await expect(dialog(page)).toContainText('山田 花 / 090-1234-5678')
		await expect(dialog(page)).toContainText(
			'保有中のチケットの券面もこの名義に変わります',
		)
		await expect(
			dialog(page).getByRole('button', { name: 'キャンセル' }),
		).toBeFocused()
		// The dialog is the top-most element over the open sheet.
		expect(
			await onTop(page, '[data-testid="settings-personal-details-confirm"]'),
		).toBe(true)
		expect(callsOf(calls, 'UserService/Update')).toHaveLength(0)
	})

	test('keeps Tab and Shift+Tab inside the sheet while the confirmation is closed', async ({
		page,
	}) => {
		await openAsFan(page, { fullName: '山田 花子' })
		await row(page).click()
		const phone = page.getByTestId('settings-phone-number')
		// The sheet's handle is its first control, the close button.
		const handle = page.locator('.handle-bar:visible')
		await handle.focus()
		// Save is disabled for an unchanged form, so the phone field is the
		// last control; the closed dialog's buttons must not count.
		await page.keyboard.press('Shift+Tab')
		await expect(phone).toBeFocused()
		await page.keyboard.press('Tab')
		await expect(handle).toBeFocused()
	})

	// Cancel is a fixture test (settings-route.fixture.spec.ts); only a real
	// browser turns the Escape key into a close of the top-layer dialog.
	test(`@spec ${SETTINGS} "Fan cancels the confirmation" (Escape)`, async ({
		page,
	}) => {
		const calls = await openAsFan(page, { fullName: '山田 花子' })
		await row(page).click()
		await page.getByTestId('settings-full-name').fill('鈴木 一郎')
		await page.getByTestId('settings-personal-details-save').click()
		await expect(dialog(page)).toBeVisible()

		await page.keyboard.press('Escape')

		await expect(dialog(page)).toBeHidden()
		// The sheet stays open with the fan's input.
		await expect(page.getByTestId('settings-full-name')).toBeVisible()
		await expect(page.getByTestId('settings-full-name')).toHaveValue(
			'鈴木 一郎',
		)
		expect(callsOf(calls, 'UserService/Update')).toHaveLength(0)
	})
})

test.describe('sign out', () => {
	const signOut = (page: Page) =>
		page.getByRole('button', { name: 'サインアウト', exact: true }).first()
	const dialog = (page: Page) =>
		page.getByRole('alertdialog', { name: 'サインアウトしますか？' })

	// Cancel is a fixture test (settings-route.fixture.spec.ts); only a real
	// browser turns the Escape key into a close of the top-layer dialog.
	test(`@spec ${SETTINGS} "Sign out cancelled" (Escape)`, async ({ page }) => {
		let endSession = false
		await page.route(`${OIDC_AUTHORITY}/oidc/v1/end_session**`, (route) => {
			endSession = true
			return route.abort()
		})
		await openAsFan(page)
		await signOut(page).click()
		await expect(dialog(page)).toBeVisible()
		await page.keyboard.press('Escape')
		await expect(dialog(page)).toBeHidden()
		expect(new URL(page.url()).pathname).toBe('/settings')
		await expect(signOut(page)).toBeVisible()
		expect(endSession).toBe(false)
	})

	test(`@spec ${SETTINGS} "Sign out action"`, async ({ page }) => {
		// The seed signs the fan in again on every load, so the return to the
		// Landing Page is checked in carry-locale-across-sign-out.spec.ts; here
		// the confirmation leads to the identity provider's end of session.
		await page.route(`${OIDC_AUTHORITY}/oidc/v1/end_session**`, (route) =>
			route.fulfill({ status: 200, contentType: 'text/html', body: '' }),
		)
		await openAsFan(page)
		await signOut(page).click()
		const endSession = page.waitForRequest((req) =>
			req.url().startsWith(`${OIDC_AUTHORITY}/oidc/v1/end_session`),
		)
		await dialog(page).getByRole('button', { name: 'サインアウト' }).click()
		await endSession
	})

	test(`@spec ${SETTINGS} "Sign out apart from account rows"`, async ({
		page,
	}) => {
		await openAsFan(page)
		const about = page.locator('settings-route section', {
			has: page.locator('h2', { hasText: 'このアプリについて' }),
		})
		const lastRow = await box(about.locator('.list-row').last())
		const group = await box(page.getByTestId('settings-sign-out-group'))
		expect(group.y - (lastRow.y + lastRow.height)).toBeGreaterThanOrEqual(24)
	})
})

test(`@spec ${GUEST_STORY} "Guest navigates to Settings after timetable"`, async ({
	page,
}) => {
	await page.addInitScript(() => {
		localStorage.setItem('onboardingComplete', 'true')
		localStorage.setItem('onboarding.celebrationShown', '1')
		localStorage.setItem('pwa.installed', 'true')
		localStorage.setItem('guest.home', 'JP-13')
	})
	await mockFanRpc(page)
	await openShell(page, '/timetable')
	await page.locator('action-menu .action-menu-toggle').click()
	await page.locator('action-menu .fab-item[data-action-id="settings"]').click()
	await page.waitForURL((url) => url.pathname === '/settings')
	await expect(page.getByTestId('settings-sign-in')).toBeVisible()
})

test(`@spec ${GUEST_STORY} "Guest navigates to Tickets after timetable"`, async ({
	page,
}) => {
	await page.addInitScript(() => {
		localStorage.setItem('onboardingComplete', 'true')
		localStorage.setItem('onboarding.celebrationShown', '1')
		localStorage.setItem('pwa.installed', 'true')
		localStorage.setItem('guest.home', 'JP-13')
		localStorage.setItem('language', 'ja')
	})
	await mockFanRpc(page)
	await openShell(page, '/timetable')
	await tapTab(page, 'tickets')
	await page.waitForURL((url) => url.pathname === '/tickets')
	// The Tickets screen's own empty state, not a redirect.
	await expect(page.locator('tickets-route')).toBeVisible()
	await expect(
		page.getByText('Liverty Music でチケットをゲットして'),
	).toBeVisible()
	expect(new URL(page.url()).pathname).toBe('/tickets')
})

/**
 * Where the lines of every Settings label and value break, and which text is
 * cut off. A break is inside a word when it parts two letters of one Latin or
 * katakana run.
 */
const textLayout = (page: Page) =>
	page.locator('settings-route').evaluate((route) => {
		const inWord = /^(?:[A-Za-z0-9-]{2}|[\u30A1-\u30FC]{2})$/
		const texts = [
			...route.querySelectorAll<HTMLElement>(
				'.list-item-label, .list-item-supporting, .settings-row-label',
			),
		]
		const broken: string[] = []
		const cut: string[] = []
		for (const el of texts) {
			if (el.scrollWidth > Math.ceil(el.getBoundingClientRect().width))
				cut.push(el.textContent?.trim() ?? '')
			const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
			for (let node = walker.nextNode(); node; node = walker.nextNode()) {
				const text = node.textContent ?? ''
				const range = document.createRange()
				let previous: number | undefined
				for (let i = 0; i < text.length; i++) {
					range.setStart(node, i)
					range.setEnd(node, i + 1)
					const top = range.getClientRects()[0]?.top
					if (
						previous !== undefined &&
						top !== undefined &&
						top > previous + 1 &&
						inWord.test(text.slice(i - 1, i + 1))
					)
						broken.push(`${text.slice(0, i)}|${text.slice(i)}`.trim())
					if (top !== undefined) previous = top
				}
			}
		}
		return { count: texts.length, broken, cut }
	})

for (const language of ['ja', 'en'] as const) {
	test(`@spec ${SETTINGS} "Home area at larger text" (${language})`, async ({
		page,
	}) => {
		await page.setViewportSize({ width: 360, height: 800 })
		await openAsFan(
			page,
			{ fullName: '山田 太郎', phoneNumber: '+819012345678' },
			language,
		)
		await page.addStyleTag({ content: ':root { font-size: 130% }' })
		await page.evaluate(() => document.fonts.ready)

		const phone = page
			.getByTestId('settings-personal-details-row')
			.locator('.list-item-supporting')
		await expect(phone).toHaveText('090-1234-5678')
		const layout = await textLayout(page)
		expect(layout.count).toBeGreaterThan(20)
		expect(layout.broken).toEqual([])
		expect(layout.cut).toEqual([])
		// One line: the number itself is not split.
		const lines = await phone.evaluate((el) => {
			const range = document.createRange()
			range.selectNodeContents(el)
			return new Set([...range.getClientRects()].map((r) => Math.round(r.top)))
				.size
		})
		expect(lines).toBe(1)
		await page.screenshot({
			path: `test-results/settings-130-${language}.png`,
			fullPage: true,
		})
	})
}

test.describe('the Animation switch', () => {
	const toggle = (page: Page) =>
		page.getByRole('switch', { name: 'アニメーション' })

	/** Opens Settings with a field of bubbles to look at on Discovery. */
	const openWithBubbles = (page: Page) =>
		openAsFan(page, {}, 'ja', {
			'ArtistService/ListTop': {
				artists: ['Vaundy', 'SUPER BEAVER', 'UVERworld'].map((name, i) => ({
					id: { value: `00000000-0000-4000-8000-00000000000${i}` },
					name: { value: name },
					mbid: { value: '' },
				})),
			},
		})

	/** The running idle animation of each equalizer bar, or 'none'. */
	const sway = async (page: Page) => {
		await tapTab(page, 'timetable')
		const bars = page.locator('action-menu .fab-bar')
		await expect(bars.first()).toBeAttached()
		return bars.evaluateAll((els) =>
			els.map((el) => getComputedStyle(el).animationName),
		)
	}
	const SWAYING = [
		'fab-bar-sway-first',
		'fab-bar-sway-second',
		'fab-bar-sway-third',
	]
	const STILL = ['none', 'none', 'none']

	/** Discovery's water has drawn its picture, and moves or stands still. */
	const expectWater = async (page: Page, moving: boolean) => {
		await tapTab(page, 'discovery')
		const canvas = page.locator('discovery-water canvas')
		await expect(canvas).toHaveAttribute('data-drawn', 'true')
		await expect(canvas).toHaveAttribute('data-running', String(moving))
	}

	/** Whether two pictures of the bubble field in a row are the same. */
	const bubblesStill = async (page: Page) => {
		const field = await box(page.locator('artist-bubbles'))
		const picture = () =>
			page.screenshot({
				// Above the orb, whose particles the switch does not stop.
				clip: { ...field, height: field.height - 120 },
				style: 'discovery-water { visibility: hidden }',
			})
		const first = await picture()
		return first.equals(await picture())
	}
	/** The bubbles come to rest and stay there. */
	const expectBubblesStill = (page: Page) =>
		expect.poll(() => bubblesStill(page), { timeout: 30_000 }).toBe(true)

	test(`@spec ${SETTINGS} "Turned off"`, async ({ page }) => {
		await openWithBubbles(page)
		await expect(toggle(page)).toHaveAttribute('aria-checked', 'true')
		await toggle(page).click()
		await expect(toggle(page)).toHaveAttribute('aria-checked', 'false')
		expect(await sway(page)).toEqual(STILL)
		await expectWater(page, false)
		await expectBubblesStill(page)

		// Opened again.
		await page.reload()
		await expectWater(page, false)
		await expectBubblesStill(page)
		expect(await sway(page)).toEqual(STILL)
	})

	test(`@spec ${SETTINGS} "Device asks to reduce motion"`, async ({ page }) => {
		await page.emulateMedia({ reducedMotion: 'reduce' })
		await openWithBubbles(page)
		await expect(toggle(page)).toHaveAttribute('aria-checked', 'false')
		expect(await sway(page)).toEqual(STILL)
		await expectWater(page, false)
		await expectBubblesStill(page)
	})

	test(`@spec ${SETTINGS} "Chosen over the device setting"`, async ({
		page,
	}) => {
		await page.emulateMedia({ reducedMotion: 'reduce' })
		await openWithBubbles(page)
		await toggle(page).click()
		await expect(toggle(page)).toHaveAttribute('aria-checked', 'true')
		expect(await sway(page)).toEqual(SWAYING)
		await expectWater(page, true)
		// The drift itself is checked at rest in
		// test/components/artist-bubbles.spec.ts.
		await expect.poll(() => bubblesStill(page)).toBe(false)
	})
})

test(`@spec ${SETTINGS} "Next start"`, async ({ page }) => {
	await mockPushBrowser(page, { subscribed: true })
	const calls = await openAsFan(page, {}, 'ja', {
		'PushSubscriptionService/Get': {
			subscription: { endpoint: { value: PUSH_ENDPOINT } },
		},
	})
	const toggle = page
		.locator('settings-switch-row', { hasText: 'プッシュ通知' })
		.getByRole('switch')
	await expect(toggle).toHaveAttribute('aria-checked', 'true')

	await toggle.click()
	await expect(toggle).toHaveAttribute('aria-checked', 'false')
	await expect.poll(() => browserSubscribed(page)).toBe(false)

	await page.reload()

	await expect(page.locator('settings-route')).toBeVisible()
	// The first screen waits for the load of the User, which resolves push state.
	await expect(toggle).toHaveAttribute('aria-checked', 'false')
	expect(await browserSubscribed(page)).toBe(false)
	expect(callsOf(calls, 'PushSubscriptionService/Create')).toEqual([])
})

test(`@spec ${SETTINGS} "Older tab"`, async ({ context }) => {
	const first = await context.newPage()
	const second = await context.newPage()
	const events = []
	for (const tab of [first, second]) {
		await enableAnalytics(tab)
		events.push(await recordPostHog(tab))
		await openAsFan(tab)
	}
	// Both tabs send events until Analytics is off.
	for (const sent of events) {
		await expect.poll(() => sent.length, { timeout: 15_000 }).toBeGreaterThan(0)
	}
	// Analytics, then Session replay.
	const consentSwitch = (tab: Page, index: number) =>
		tab.locator('settings-consent-row').nth(index).getByRole('switch')

	await first.bringToFront()
	await consentSwitch(first, 0).click()
	await expect(consentSwitch(first, 0)).toHaveAttribute('aria-checked', 'false')
	await second.bringToFront()
	await consentSwitch(second, 1).click()
	await expect(consentSwitch(second, 1)).toHaveAttribute(
		'aria-checked',
		'false',
	)

	const stored = await second.evaluate(() =>
		JSON.parse(localStorage.getItem('consent.state') ?? '{}'),
	)
	expect(stored).toMatchObject({ analytics: false, sessionReplay: false })
	// Both tabs show both as off.
	for (const tab of [first, second]) {
		await expect(consentSwitch(tab, 0)).toHaveAttribute('aria-checked', 'false')
		await expect(consentSwitch(tab, 1)).toHaveAttribute('aria-checked', 'false')
	}

	// An event from before the choice may still be on its way in a batch.
	const off = Date.now()
	for (const tab of [first, second]) {
		await tab.bringToFront()
		await tapTab(tab, 'my-artists')
		await expect(tab).toHaveURL(/\/my-artists$/)
	}
	// Longer than the SDK holds a batch: nothing signals that none follows.
	await second.waitForTimeout(4000)
	const late = events
		.flat()
		.filter(({ timestamp }) => !(Date.parse(timestamp ?? '') <= off))
	expect(late.map(({ event }) => event)).toEqual([])
})

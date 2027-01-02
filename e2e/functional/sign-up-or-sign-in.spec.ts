import { OIDC_AUTHORITY } from '../support/auth-mocks'
import { concertWire } from '../support/concert-wire'
import { fakeId } from '../support/fake-id'
import {
	callsOf,
	connectError,
	FAN_CLIENT_ID,
	FAN_EMAIL,
	mockFanRpc,
	mockIdentityProvider,
} from '../support/fan-auth'
import {
	enableAnalytics,
	named,
	recordPostHog,
	type SentEvent,
} from '../support/posthog'
import { openTicket, questDialog, ticket } from '../support/quest'
import { expect, type Page, test } from '../support/test'
import { leaveOpening } from '../support/welcome-screens'

// The first page load compiles the app on the dev server; allow for it.
test.describe.configure({ timeout: 60_000 })

/**
 * Every start of sign-up or sign-in is reported with where it started, just
 * before the app leaves for hosted login. PostHog and the backend are mocked;
 * hosted login answers with an empty page, so the test sees the moment the
 * app leaves.
 */

const STORY = 'stories/sign-up-or-sign-in'

/** Seed a guest who finished onboarding, once per test. */
async function seedGuest(
	page: Page,
	extra: Record<string, string> = {},
): Promise<void> {
	await page.context().addInitScript((extra) => {
		if (localStorage.getItem('__e2e_seeded')) return
		localStorage.setItem('__e2e_seeded', '1')
		localStorage.setItem('onboardingComplete', 'true')
		localStorage.setItem('ui.notificationPromptDismissed', 'true')
		localStorage.setItem('guest.home', 'JP-13')
		for (const [k, v] of Object.entries(extra)) localStorage.setItem(k, v)
	}, extra)
}

/**
 * Answer the hosted login's authorize request with an empty page and resolve
 * with the time the app left for it.
 */
function leavesForHostedLogin(page: Page): Promise<number> {
	return new Promise((resolve) => {
		void page.route(`${OIDC_AUTHORITY}/oauth/v2/authorize**`, (route) => {
			resolve(Date.now())
			return route.fulfill({ contentType: 'text/html', body: '<p>login</p>' })
		})
	})
}

/** Wait until the app has loaded the SDK (its first page view arrived). */
async function analyticsReady(events: SentEvent[]): Promise<void> {
	await expect
		.poll(() => named(events, '$pageview').length, { timeout: 20_000 })
		.toBeGreaterThan(0)
}

test.describe('starts of sign-up and sign-in are reported', () => {
	test.beforeEach(async ({ page }) => {
		await mockFanRpc(page)
		await enableAnalytics(page)
	})

	test(`@spec ${STORY} "Sign-up from the prompt card"`, async ({ page }) => {
		// My Artists shows the card above a list that has an artist.
		await seedGuest(page, {
			'guest.followedArtists': JSON.stringify([
				{
					artist: { id: fakeId('prompt-artist'), name: 'The Band', mbid: '' },
					hype: 'nearby',
				},
			]),
		})
		const events = await recordPostHog(page)
		const left = leavesForHostedLogin(page)
		await page.goto('/my-artists')
		await analyticsReady(events)

		await page
			.locator('.prompt-card[data-kind="sign_up"] .prompt-card-action')
			.click({ timeout: 20_000 })
		const leftAt = await left

		await expect
			.poll(() => named(events, 'auth.started'), { timeout: 15_000 })
			.toHaveLength(1)
		const [started] = named(events, 'auth.started')
		expect(started.properties).toMatchObject({
			kind: 'sign_up',
			source: 'my_artists_prompt',
		})
		// Captured before the app left for hosted login.
		expect(Date.parse(started.timestamp ?? '')).toBeLessThanOrEqual(leftAt)
	})

	test(`@spec ${STORY} "Sign-in from the landing page"`, async ({ page }) => {
		const events = await recordPostHog(page)
		const left = leavesForHostedLogin(page)
		await page.goto('/welcome')
		await analyticsReady(events)

		await leaveOpening(page)
		await page.getByTestId('welcome-login').first().click({ timeout: 20_000 })
		await left

		await expect
			.poll(() => named(events, 'auth.started'), { timeout: 15_000 })
			.toHaveLength(1)
		expect(named(events, 'auth.started')[0].properties).toMatchObject({
			kind: 'sign_in',
			source: 'welcome',
		})
	})

	test(`@spec ${STORY} "Analytics off"`, async ({ page }) => {
		await seedGuest(page, {
			'consent.state': JSON.stringify({
				version: 2,
				analytics: false,
				sessionReplay: true,
			}),
		})
		const events = await recordPostHog(page)
		const left = leavesForHostedLogin(page)
		await page.goto('/settings')

		await page.getByTestId('settings-sign-up').click({ timeout: 20_000 })
		await left
		// Give a suppressed capture time to have arrived.
		// eslint-disable-next-line playwright/no-wait-for-timeout -- an absence check; a suppressed capture has no event to wait for
		await page.waitForTimeout(1_500)

		expect(named(events, 'auth.started')).toEqual([])
	})
})

test.describe('a new account without a home', () => {
	test.use({ locale: 'ja-JP' })
	const EVENT_ID = fakeId('signup-home-event')
	const USER_ID = '00000000-0000-4000-8000-c00000000002'

	function concert() {
		const d = new Date()
		d.setDate(d.getDate() + 30)
		return {
			id: { value: EVENT_ID },
			performers: [
				{
					id: { value: fakeId('signup-home-artist') },
					name: { value: 'The Band' },
					mbid: { value: '' },
				},
			],
			series: {
				id: { value: fakeId('signup-home-series') },
				title: { value: 'Home Tour 2026' },
				publishState: 'PUBLISH_STATE_PUBLISHED',
			},
			localDate: {
				value: {
					year: d.getFullYear(),
					month: d.getMonth() + 1,
					day: d.getDate(),
				},
			},
			venue: { name: { value: 'Zepp' }, adminArea: { value: 'JP-13' } },
		}
	}

	// @spec components/infrastructure/fan/web/global/home-area-selector "New account without a home opens the Timetable"
	// @spec components/infrastructure/fan/web/global/home-area-selector "Concert page does not ask"
	// @spec components/infrastructure/fan/web/global/home-area-selector "Sheet left without a choice"
	test(`@spec ${STORY} "Sign-up from the concert page without a home"`, async ({
		page,
	}) => {
		let home: Record<string, unknown> | undefined
		const calls = await mockFanRpc(page, {
			'ConcertService/Get': concertWire({ concert: concert() }),
			'ConcertService/ListBySeries': concertWire({ concerts: [concert()] }),
			// No account for this identity until Create stores one; Create
			// succeeds without a home.
			'UserService/Get': () =>
				callsOf(calls, 'UserService/Create').length > 0
					? { body: { user: user(home) } }
					: connectError('not_found', 404),
			'UserService/Create': () => ({ body: { user: user(home) } }),
			'UserService/SetHome': (body) => {
				home = body.home as Record<string, unknown>
				return { body: { user: user(home) } }
			},
		})
		await mockIdentityProvider(page)

		await page.goto(`/concerts/${EVENT_ID}`)
		await expect(page.getByText('Home Tour 2026').first()).toBeVisible({
			timeout: 20_000,
		})
		await page.getByTestId('event-signup').click()

		// The account is created without a home and the concert page opens again,
		// signed in, with no home sheet.
		await expect(page).toHaveURL(new RegExp(`/concerts/${EVENT_ID}$`), {
			timeout: 20_000,
		})
		await expect(page.getByTestId('event-signup')).toHaveCount(0)
		expect(
			callsOf(calls, 'UserService/Create').at(-1)?.body.home,
		).toBeUndefined()
		const sheet = page.locator('home-area-selector .selector-content')
		await expect(sheet).toBeHidden()

		// The Timetable asks for the home in a prompt that cannot be closed.
		await page.goto('/timetable')
		await expect(sheet).toBeVisible({ timeout: 20_000 })
		await page.keyboard.press('Escape')
		await page.mouse.click(5, 5)
		await expect(sheet).toBeVisible()
		expect(callsOf(calls, 'UserService/SetHome')).toHaveLength(0)

		// Leaving without a choice: closing and reopening the app asks again,
		// still signed in (the app reads the account on start).
		const getsBefore = callsOf(calls, 'UserService/Get').length
		await page.reload()
		await expect(sheet).toBeVisible({ timeout: 20_000 })
		await expect
			.poll(() => callsOf(calls, 'UserService/Get').length)
			.toBeGreaterThan(getsBefore)

		// Choosing 東京 saves JP-13 to the account and closes the sheet.
		await sheet.getByRole('button', { name: '東京', exact: true }).click()
		await expect(sheet).toBeHidden()
		expect(
			callsOf(calls, 'UserService/SetHome').at(-1)?.body.home,
		).toMatchObject({
			countryCode: 'JP',
			level1: 'JP-13',
		})
	})

	function user(home?: Record<string, unknown>) {
		return {
			id: { value: USER_ID },
			email: { value: FAN_EMAIL },
			preferredLanguage: 'ja',
			...(home ? { home } : {}),
		}
	}
})

test.describe('sign-up and sign-in start only where the person chooses', () => {
	test.use({ locale: 'ja-JP' })
	const USER_ID = '00000000-0000-4000-8000-c00000000004'
	const EVENT_ID = fakeId('choose-event')
	const ARTIST = { id: fakeId('choose-artist'), name: 'The Band', mbid: '' }

	const user = {
		id: { value: USER_ID },
		email: { value: FAN_EMAIL },
		preferredLanguage: 'ja',
		home: { countryCode: 'JP', level1: 'JP-13' },
	}

	function concert() {
		const d = new Date()
		d.setDate(d.getDate() + 30)
		return {
			id: { value: EVENT_ID },
			performers: [
				{
					id: { value: ARTIST.id },
					name: { value: ARTIST.name },
					mbid: { value: '' },
				},
			],
			series: {
				id: { value: fakeId('choose-series') },
				title: { value: 'Choose Tour 2026' },
				publishState: 'PUBLISH_STATE_PUBLISHED',
			},
			localDate: {
				value: {
					year: d.getFullYear(),
					month: d.getMonth() + 1,
					day: d.getDate(),
				},
			},
			venue: { name: { value: 'Zepp' }, adminArea: { value: 'JP-13' } },
		}
	}

	/** A guest who follows The Band and chose 東京, once per test. */
	async function seedFollowingGuest(page: Page): Promise<void> {
		await seedGuest(page, {
			'onboarding.celebrationShown': '1',
			'onboarding.helpSeen:timetable': '1',
			'pwa.installed': 'true',
			'guest.followedArtists': JSON.stringify([
				{ artist: ARTIST, hype: 'nearby' },
			]),
		})
	}

	/** No account until a Create succeeds; Create answers `create`. */
	async function mockAccount(
		page: Page,
		create: () => ReturnType<typeof connectError> | { body: unknown },
	) {
		let stored = false
		const calls = await mockFanRpc(page, {
			'ConcertService/Get': concertWire({ concert: concert() }),
			'ConcertService/ListBySeries': concertWire({ concerts: [concert()] }),
			'UserService/Get': () =>
				stored ? { body: { user } } : connectError('not_found', 404),
			'UserService/Create': () => {
				const reply = create()
				if (!('status' in reply)) stored = true
				return reply as { body: Record<string, unknown> }
			},
		})
		await mockIdentityProvider(page)
		return calls
	}

	test(`@spec ${STORY} "Initiate Login from Landing Page"`, async ({
		page,
	}) => {
		await mockFanRpc(page)
		const authorize = new Promise<URL>((resolve) => {
			void page.route(`${OIDC_AUTHORITY}/oauth/v2/authorize**`, (route) => {
				resolve(new URL(route.request().url()))
				return route.fulfill({ contentType: 'text/html', body: '<p>login</p>' })
			})
		})
		await page.goto('/welcome')

		await leaveOpening(page)
		await page.getByTestId('welcome-login').first().click({ timeout: 20_000 })

		const url = await authorize
		expect(url.searchParams.get('client_id')).toBe(FAN_CLIENT_ID)
		expect(url.searchParams.get('code_challenge')).toBeTruthy()
		expect(url.searchParams.get('code_challenge_method')).toBe('S256')
	})

	test('a sign-up from the My Artists prompt card opens the Timetable', async ({
		page,
	}) => {
		await seedFollowingGuest(page)
		const calls = await mockAccount(page, () => ({ body: { user } }))
		await page.goto('/my-artists')

		await page
			.locator('.prompt-card[data-kind="sign_up"] .prompt-card-action')
			.click({ timeout: 20_000 })

		await expect
			.poll(() => callsOf(calls, 'UserService/Create').length, {
				timeout: 30_000,
			})
			.toBe(1)
		await page.waitForURL((url) => url.pathname === '/timetable', {
			timeout: 30_000,
		})
		// The card is gone once the sign-up is done.
		await expect(
			page.locator('.prompt-card[data-kind="sign_up"] .prompt-card-action'),
		).not.toBeVisible()
		// The address was confirmed in the hosted login: no sheet asks for it.
		await expect(page.locator('dialog[open]')).toHaveCount(0)
	})

	test(`@spec ${STORY} "Sign-up from the sign-up quest ticket"`, async ({
		page,
	}) => {
		await seedFollowingGuest(page)
		const calls = await mockAccount(page, () => ({ body: { user } }))
		await page.goto('/timetable')

		await openTicket(page, 'sign-up')
		await page.getByTestId('quest-go').click()

		await expect
			.poll(() => callsOf(calls, 'UserService/Create').length, {
				timeout: 30_000,
			})
			.toBe(1)
		await page.waitForURL((url) => url.pathname === '/timetable', {
			timeout: 30_000,
		})
		// @spec components/infrastructure/fan/web/global/quest-ticket "Back from sign-up"
		await expect(questDialog(page)).toHaveAttribute('data-torn', 'true', {
			timeout: 20_000,
		})
		await expect(page.locator('dialog[open]')).toHaveCount(0, {
			timeout: 10_000,
		})
		await expect(ticket(page, 'sign-up')).toHaveCount(0)
		// @spec components/infrastructure/fan/web/global/notification-prompt "Offer after sign-up"
		const offer = await openTicket(page, 'push')
		await expect(
			offer.getByRole('button', { name: /通知をオン|Turn on/ }),
		).toBeVisible()
	})

	test(`@spec ${STORY} "Sign-up from a concert page returns to it"`, async ({
		page,
	}) => {
		await seedFollowingGuest(page)
		const calls = await mockAccount(page, () => ({ body: { user } }))
		await page.goto(`/concerts/${EVENT_ID}`)
		await expect(page.getByText('Choose Tour 2026').first()).toBeVisible({
			timeout: 20_000,
		})

		await page.getByTestId('event-signup').click()

		await expect(page).toHaveURL(new RegExp(`/concerts/${EVENT_ID}$`), {
			timeout: 30_000,
		})
		await expect(page.getByTestId('event-signup')).toHaveCount(0)
		expect(callsOf(calls, 'UserService/Create')).toHaveLength(1)
		await expect(page.locator('dialog[open]')).toHaveCount(0)
	})

	test('a sign-up from the Plan screen returns to it and opens no sheet', async ({
		page,
	}) => {
		await seedFollowingGuest(page)
		const calls = await mockAccount(page, () => ({ body: { user } }))
		await page.goto('/settings/plan')

		await page.getByTestId('plan-sign-up').click({ timeout: 20_000 })

		await expect
			.poll(() => callsOf(calls, 'UserService/Create').length, {
				timeout: 30_000,
			})
			.toBe(1)
		await page.waitForURL((url) => url.pathname === '/settings/plan', {
			timeout: 30_000,
		})
		await expect(page.getByTestId('plan-guest')).toHaveCount(0)
		await expect(page.locator('dialog[open]')).toHaveCount(0)
	})

	test(`@spec ${STORY} "No forced sign-up"`, async ({ page }) => {
		await seedFollowingGuest(page)
		await mockFanRpc(page, {
			'ConcertService/ListByArtists': concertWire({ groups: [] }),
		})
		let authorized = false
		await page.route(`${OIDC_AUTHORITY}/oauth/v2/authorize**`, (route) => {
			authorized = true
			return route.fulfill({ contentType: 'text/html', body: '<p>login</p>' })
		})

		await page.goto('/my-artists')
		await expect(
			page.locator('.prompt-card[data-kind="sign_up"] .prompt-card-action'),
		).toBeVisible({
			timeout: 20_000,
		})
		// eslint-disable-next-line playwright/no-wait-for-timeout -- an absence check; a forced sign-up has no event to wait for
		await page.waitForTimeout(1_500)

		expect(authorized).toBe(false)
		expect(new URL(page.url()).pathname).toBe('/my-artists')
		await expect(page.locator('dialog:modal')).toHaveCount(0)
	})

	// The email belongs to another identity until that is cleared up; the
	// identity of a removed account never gets a record again.
	for (const { code, status, clears } of [
		{ code: 'already_exists', status: 409, clears: true },
		{ code: 'failed_precondition', status: 400, clears: false },
	]) {
		test(`@spec ${STORY} "Registration Callback API Failure" (${code})`, async ({
			page,
		}) => {
			await seedFollowingGuest(page)
			let blocked = true
			const calls = await mockAccount(page, () =>
				blocked ? connectError(code, status) : { body: { user } },
			)
			const creates = () => callsOf(calls, 'UserService/Create').length
			const logged: string[] = []
			page.on('console', (message) => logged.push(message.text()))
			await page.goto('/my-artists')

			await page
				.locator('.prompt-card[data-kind="sign_up"] .prompt-card-action')
				.click({ timeout: 20_000 })

			// The authentication completes and the app opens, signed in.
			await page.waitForURL((url) => !url.pathname.startsWith('/auth/'), {
				timeout: 30_000,
			})
			await expect(
				page.getByText('サインインできませんでした', { exact: false }),
			).toHaveCount(0)
			expect(creates()).toBeGreaterThan(0)
			// The callback logs the failure.
			await expect
				.poll(() => logged.filter((t) => t.includes('Auth callback error')))
				.toHaveLength(1)
			// Not the same-named button of the page error that stands in Settings
			// while the account cannot be used.
			const signOut = page
				.getByTestId('settings-sign-out-group')
				.getByRole('button', { name: 'サインアウト' })
			await page.goto('/settings')
			await expect(signOut).toBeVisible({ timeout: 20_000 })

			// A later start calls Create again.
			blocked = !clears
			const before = creates()
			await page.reload()
			await expect(signOut).toBeVisible({ timeout: 20_000 })
			await expect.poll(creates).toBeGreaterThan(before)

			// Once it has made the record, the start after it only reads it.
			const after = creates()
			const reads = callsOf(calls, 'UserService/Get').length
			await page.reload()
			await expect(signOut).toBeVisible({ timeout: 20_000 })
			await expect
				.poll(() => callsOf(calls, 'UserService/Get').length)
				.toBeGreaterThan(reads)
			if (clears) expect(creates()).toBe(after)
			else await expect.poll(creates).toBeGreaterThan(after)
		})
	}
})

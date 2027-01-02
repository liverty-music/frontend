import ja from '../../src/locales/ja/translation.json' with { type: 'json' }
import { OIDC_AUTHORITY } from '../support/auth-mocks'
import {
	type FailingServer,
	INTERNAL,
	openFailingServer,
} from '../support/failing-server'
import {
	FAN_CLIENT_ID,
	FAN_EMAIL,
	FAN_SUB,
	mockIdentityProvider,
} from '../support/fan-auth'
import { REFUSED_REFRESH } from '../support/refused-refresh'
import { expect, type Page, test } from '../support/test'

/**
 * A session the app ended because it could not be renewed, in the running app:
 * the snack that says so, how long it stays and what ends it.
 */

// The first page load compiles the app on the dev server; allow for it.
test.describe.configure({ timeout: 120_000 })
test.use({ viewport: { width: 390, height: 844 }, locale: 'ja-JP' })

const SPEC = 'components/infrastructure/fan/web/global/error-messages'
const SESSION_KEY = `oidc.user:${OIDC_AUTHORITY}:${FAN_CLIENT_ID}`

const expired = (page: Page) =>
	page.locator('.snack-item', { hasText: ja.failure.signInExpired.title })

/** A session the provider can be asked to renew, stored once per browser. */
async function signInOnce(page: Page): Promise<void> {
	await page.addInitScript(
		({ key, sub, email }) => {
			if (localStorage.getItem('e2e.seeded')) return
			localStorage.setItem('e2e.seeded', '1')
			localStorage.setItem(
				key,
				JSON.stringify({
					id_token: 'fake-id-token',
					access_token: 'token-0',
					refresh_token: 'refresh-0',
					token_type: 'Bearer',
					scope: 'openid profile email',
					profile: { sub, email },
					expires_at: Math.floor(Date.now() / 1000) + 3600,
				}),
			)
		},
		{ key: SESSION_KEY, sub: FAN_SUB, email: FAN_EMAIL },
	)
}

/** The fan's app, with a provider that renews nothing and signs in anew. */
async function open(
	page: Page,
	address: string,
	...failing: string[]
): Promise<FailingServer> {
	const server = await openFailingServer(page, { signIn: signInOnce })
	server.fail(INTERNAL, ...failing)
	await mockIdentityProvider(page)
	await page.route(`${OIDC_AUTHORITY}/oauth/v2/token`, (route) =>
		route.request().postData()?.includes('grant_type=refresh_token')
			? route.fulfill(REFUSED_REFRESH)
			: route.fallback(),
	)
	await page.route(`${OIDC_AUTHORITY}/oidc/v1/end_session**`, (route) => {
		const url = new URL(route.request().url())
		return route.fulfill({
			status: 302,
			headers: {
				location: url.searchParams.get('post_logout_redirect_uri') ?? '',
			},
		})
	})
	await page.goto(address)
	return server
}

/** The stored session's access token runs out. */
function lapse(page: Page): Promise<void> {
	return page.evaluate((key) => {
		const user = JSON.parse(localStorage.getItem(key) ?? '{}')
		user.expires_at = Math.floor(Date.now() / 1000) - 60
		localStorage.setItem(key, JSON.stringify(user))
	}, SESSION_KEY)
}

/** A fan on My Artists whose session expires before the list is read again. */
async function expireOnMyArtists(page: Page): Promise<void> {
	await open(page, '/timetable')
	await expect(page.locator('concert-card').first()).toBeVisible({
		timeout: 30_000,
	})
	await lapse(page)
	await page.locator('.nav-tab[data-nav="my-artists"]').click()
	await expect(page).toHaveURL(/\/welcome/, { timeout: 30_000 })
	await expect(expired(page)).toBeVisible({ timeout: 30_000 })
}

/** Carries the shown snack past half its width, as a finger does. */
async function swipeAway(page: Page): Promise<void> {
	const box = await expired(page).boundingBox()
	if (!box) throw new Error('no snack to swipe')
	await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
	await page.mouse.wheel(box.width, 0)
}

test(`@spec ${SPEC} "Expired while the app is open" @spec ${SPEC} "A reload before the fan answers"`, async ({
	page,
}) => {
	await expireOnMyArtists(page)
	await expect(expired(page)).toContainText(ja.failure.signInExpired.body)
	// A fixed wait: nothing signals that the snack does not leave.
	// eslint-disable-next-line playwright/no-wait-for-timeout
	await page.waitForTimeout(30_000)
	await expect(expired(page)).toBeVisible()

	await page.reload()
	await expect(expired(page)).toBeVisible({ timeout: 30_000 })
})

for (const [address, method] of [
	['/tickets', 'TicketService/List'],
	['/notifications', 'NotificationService/List'],
] as const) {
	// Each of these screens would take the fan for a guest, and ask nothing.
	test(`@spec ${SPEC} "A retry after the sign-in expired" (${address})`, async ({
		page,
	}) => {
		await open(page, address, method)
		const retry = page.getByTestId('page-error-retry')
		await expect(retry).toBeVisible({ timeout: 30_000 })
		// The access token of an hour runs out.
		await page.clock.setSystemTime(Date.now() + 2 * 60 * 60 * 1000)
		await lapse(page)
		await retry.click()
		await expect(page).toHaveURL(/\/welcome/, { timeout: 30_000 })
		await expect(expired(page)).toBeVisible({ timeout: 30_000 })
	})
}

test(`@spec ${SPEC} "Expired when the app starts"`, async ({ page }) => {
	await open(page, '/discovery')
	await expect(page.locator('.nav-tab').first()).toBeVisible({
		timeout: 30_000,
	})
	await lapse(page)
	await page.goto('/discovery')
	await expect(expired(page)).toBeVisible({ timeout: 30_000 })
	await expect(page).toHaveURL(/\/discovery$/)
})

test(`@spec ${SPEC} "Logging in again" @spec ${SPEC} "A reload after signing in"`, async ({
	page,
}) => {
	await expireOnMyArtists(page)
	await expired(page)
		.getByRole('button', { name: ja.failure.signInExpired.action })
		.click()

	await expect(page).toHaveURL(/\/my-artists$/, { timeout: 30_000 })
	await expect(page.locator('.artist-row')).toHaveCount(1, { timeout: 30_000 })
	await expect(expired(page)).toHaveCount(0)
	await page.reload()
	await expect(page.locator('.artist-row')).toHaveCount(1, { timeout: 30_000 })
	await expect(expired(page)).toHaveCount(0)
})

test(`@spec ${SPEC} "A reload after the fan swiped it away"`, async ({
	page,
}) => {
	await expireOnMyArtists(page)
	await swipeAway(page)
	await expect(expired(page)).toHaveCount(0)
	await page.reload()
	await expect(page.locator('welcome-route')).toBeVisible({ timeout: 30_000 })
	// A fixed wait: nothing signals that no snack follows.
	// eslint-disable-next-line playwright/no-wait-for-timeout
	await page.waitForTimeout(2_000)
	await expect(expired(page)).toHaveCount(0)
})

test(`@spec ${SPEC} "A sign-out the fan asked for"`, async ({ page }) => {
	await open(page, '/settings')
	await page
		.getByTestId('settings-sign-out-group')
		.getByRole('button', { name: 'サインアウト' })
		.click({ timeout: 30_000 })
	await page
		.getByRole('alertdialog', { name: 'サインアウトしますか？' })
		.getByRole('button', { name: 'サインアウト' })
		.click()
	await expect(page).toHaveURL(/\/welcome/, { timeout: 30_000 })
	await expect(page.locator('welcome-route')).toBeVisible({ timeout: 30_000 })
	// A fixed wait: nothing signals that no snack follows.
	// eslint-disable-next-line playwright/no-wait-for-timeout
	await page.waitForTimeout(2_000)
	await expect(expired(page)).toHaveCount(0)
})

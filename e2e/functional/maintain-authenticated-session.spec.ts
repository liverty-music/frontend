import { OIDC_AUTHORITY } from '../support/auth-mocks'
import { FAN_CLIENT_ID, FAN_EMAIL, FAN_SUB } from '../support/fan-auth'
import { type BrowserContext, expect, test } from '../support/test'

// The first page load compiles the app on the dev server; allow for it.
test.describe.configure({ timeout: 60_000 })

/**
 * The app opens with an access token about to expire, against a mocked backend
 * and an identity provider whose refresh tokens work once, as Zitadel's do.
 */

const STORY = 'stories/maintain-authenticated-session'
const SESSION_KEY = `oidc.user:${OIDC_AUTHORITY}:${FAN_CLIENT_ID}`

async function openWithTokenAboutToExpire(context: BrowserContext) {
	await context.addInitScript(
		({ key, sub, email }) => {
			localStorage.setItem('onboarding.celebrationShown', '1')
			localStorage.setItem('pwa.installed', 'true')
			localStorage.setItem('language', 'ja')
			if (localStorage.getItem('seeded')) return
			localStorage.setItem('seeded', '1')
			localStorage.setItem(
				key,
				JSON.stringify({
					id_token: 'fake-id-token',
					access_token: 'token-0',
					refresh_token: 'refresh-0',
					token_type: 'Bearer',
					scope: 'openid profile email',
					profile: { sub, email },
					expires_at: Math.floor(Date.now() / 1000) + 30,
				}),
			)
		},
		{ key: SESSION_KEY, sub: FAN_SUB, email: FAN_EMAIL },
	)

	/** The tokens the backend was called with, in order. */
	const sent: (string | undefined)[] = []
	/** Each renewal's refresh token, in order. */
	const renewals: (string | null)[] = []
	await context.route(`${OIDC_AUTHORITY}/oauth/v2/token`, async (route) => {
		const used = new URLSearchParams(route.request().postData() ?? '').get(
			'refresh_token',
		)
		const spent = renewals.includes(used)
		renewals.push(used)
		const n = renewals.length
		// Long enough for the other requests, and the other tab, to need a token.
		await new Promise((done) => setTimeout(done, 500))
		await route.fulfill(
			spent
				? { status: 400, json: { error: 'invalid_grant' } }
				: {
						json: {
							access_token: `token-${n}`,
							refresh_token: `refresh-${n}`,
							token_type: 'Bearer',
							expires_in: 1800,
						},
					},
		)
	})
	await context.route('**/liverty_music.rpc.**', (route) => {
		if (route.request().method() === 'OPTIONS') return route.fallback()
		sent.push(route.request().headers().authorization)
		return route.fulfill({ json: {} })
	})
	return { sent, renewals }
}

test(`@spec ${STORY} "Request with an access token about to expire"`, async ({
	page,
	context,
}) => {
	const { sent, renewals } = await openWithTokenAboutToExpire(context)

	await page.goto('/my-artists')

	await expect.poll(() => sent.length, { timeout: 30_000 }).toBeGreaterThan(1)
	expect(new Set(sent)).toEqual(new Set(['Bearer token-1']))
	expect(renewals).toEqual(['refresh-0'])
})

test(`@spec ${STORY} "Two tabs need a new access token"`, async ({
	context,
}) => {
	const { sent, renewals } = await openWithTokenAboutToExpire(context)
	const tabs = [await context.newPage(), await context.newPage()]

	await Promise.all(tabs.map((tab) => tab.goto('/my-artists')))

	await expect.poll(() => sent.length, { timeout: 30_000 }).toBeGreaterThan(3)
	for (const tab of tabs) {
		await expect(tab).toHaveURL(/\/my-artists$/)
		expect(
			await tab.evaluate((key) => localStorage.getItem(key), SESSION_KEY),
		).toContain('"access_token":"token-1"')
	}
	expect(new Set(sent)).toEqual(new Set(['Bearer token-1']))
	expect(renewals).toEqual(['refresh-0'])
})

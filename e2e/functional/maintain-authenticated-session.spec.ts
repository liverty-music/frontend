import { installAuthMocks, OIDC_AUTHORITY } from '../support/auth-mocks'
import { DEVICE_DATA, type DeviceDatum } from '../support/device-data'
import {
	connectError,
	FAN_CLIENT_ID,
	FAN_EMAIL,
	FAN_SUB,
	mockIdentityProvider,
} from '../support/fan-auth'
import { browserSubscribed, mockPushBrowser } from '../support/push-mock'
import { type BrowserContext, expect, type Page, test } from '../support/test'
import { mockTicketRpc } from '../support/virtual-ticket-backend'
import { savedTicketRecords, seedSavedTickets } from '../support/wallet'
import { pressWelcomeLogin } from '../support/welcome-login'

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

/** A fan's session whose refresh token the identity provider rejects. */
async function seedRejectedSessionWithTickets(page: Page): Promise<void> {
	await page.route(`${OIDC_AUTHORITY}/oauth/v2/token`, (route) =>
		route.fulfill({ status: 400, json: { error: 'invalid_grant' } }),
	)
	await page.route('**/liverty_music.rpc.**', (route) =>
		route.fulfill({ json: {} }),
	)
	// A same-origin document that runs none of the app, to seed the device from.
	await page.goto('/config.json')
	await seedSavedTickets(page, {
		fullName: '山田 花子',
		phoneNumber: '+819012345678',
	})
	await page.evaluate(
		({ key, sub, email }) => {
			localStorage.setItem('onboardingComplete', 'true')
			localStorage.setItem('onboarding.celebrationShown', '1')
			localStorage.setItem('pwa.installed', 'true')
			localStorage.setItem(
				key,
				JSON.stringify({
					id_token: 'fake-id-token',
					access_token: 'token-0',
					refresh_token: 'refresh-0',
					token_type: 'Bearer',
					scope: 'openid profile email',
					profile: { sub, email },
					expires_at: Math.floor(Date.now() / 1000) - 60,
				}),
			)
		},
		{ key: SESSION_KEY, sub: FAN_SUB, email: FAN_EMAIL },
	)
}

test(`@spec ${STORY} "Session rejected while the app starts"`, async ({
	page,
}) => {
	await mockPushBrowser(page, { subscribed: true })
	await seedRejectedSessionWithTickets(page)

	await page.goto('/tickets')

	await expect
		.poll(() => page.evaluate((key) => localStorage.getItem(key), SESSION_KEY))
		.toBeNull()
	await expect.poll(() => savedTicketRecords(page)).toBe(0)
	// Nor does the browser go on receiving the account's notifications.
	await expect.poll(() => browserSubscribed(page)).toBe(false)
})

/** Fan A, who is not the account the identity provider signs in next (B). */
const FAN_A = { sub: 'fan-a-sub', email: 'fan-a@example.com', token: 'token-a' }
/** The event's artist on fan A's ticket. */
const ARTIST = 'The Band'

/** Seed a signed-in session once for the browser: a sign-out is not undone. */
async function seedSessionOnce(
	context: BrowserContext,
	fan: { sub: string; email: string; token: string },
): Promise<void> {
	await context.addInitScript(
		({ key, fan }) => {
			localStorage.setItem('onboardingComplete', 'true')
			localStorage.setItem('onboarding.celebrationShown', '1')
			localStorage.setItem('pwa.installed', 'true')
			localStorage.setItem('language', 'ja')
			if (localStorage.getItem('__e2e_seeded')) return
			localStorage.setItem('__e2e_seeded', '1')
			localStorage.setItem(
				key,
				JSON.stringify({
					id_token: 'fake-id-token',
					access_token: fan.token,
					refresh_token: 'refresh-0',
					token_type: 'Bearer',
					scope: 'openid profile email',
					profile: { sub: fan.sub, email: fan.email },
					expires_at: 9999999999,
				}),
			)
		},
		{ key: SESSION_KEY, fan },
	)
}

/** Let the stored session's access token run out. */
function lapse(page: Page): Promise<void> {
	return page.evaluate((key) => {
		const user = JSON.parse(localStorage.getItem(key) ?? '{}')
		user.expires_at = Math.floor(Date.now() / 1000) - 60
		localStorage.setItem(key, JSON.stringify(user))
	}, SESSION_KEY)
}

/**
 * An identity provider that rejects every renewal, signs fan B in, and ends a
 * session by returning to the app.
 */
async function mockProviderRejectingRenewal(page: Page): Promise<void> {
	await mockIdentityProvider(page)
	await page.route(`${OIDC_AUTHORITY}/oauth/v2/token`, (route) =>
		route.request().postData()?.includes('grant_type=refresh_token')
			? route.fulfill({ status: 400, json: { error: 'invalid_grant' } })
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
}

const ticketCard = (page: Page) => page.locator('.tickets-event')

async function openTickets(page: Page): Promise<void> {
	await page.goto('/tickets')
	await expect(ticketCard(page)).toContainText(ARTIST, { timeout: 30_000 })
	await expect.poll(() => savedTicketRecords(page)).toBeGreaterThan(0)
}

function storedSub(page: Page): Promise<string | null> {
	return (
		page
			.evaluate(
				(key) =>
					JSON.parse(localStorage.getItem(key) ?? 'null')?.profile.sub ?? null,
				SESSION_KEY,
			)
			// The page is navigating: there is no answer yet.
			.catch(() => undefined as unknown as null)
	)
}

async function signOutInSettings(page: Page): Promise<void> {
	await page.goto('/settings')
	await page
		.getByRole('button', { name: 'サインアウト', exact: true })
		.first()
		.click({ timeout: 30_000 })
	await page
		.getByRole('alertdialog', { name: 'サインアウトしますか？' })
		.getByRole('button', { name: 'サインアウト' })
		.click()
	await expect.poll(() => storedSub(page)).toBeNull()
}

test(`@spec ${STORY} "Forced logout clears user data like a voluntary sign-out"`, async ({
	page,
	context,
}) => {
	await seedSessionOnce(context, FAN_A)
	await mockPushBrowser(page, { subscribed: true })
	await mockTicketRpc(page)
	await mockProviderRejectingRenewal(page)
	await openTickets(page)

	// The server refuses the open app's token, and the provider its renewal.
	await page.route('**/liverty_music.rpc.**', (route) => {
		if (route.request().method() === 'OPTIONS') return route.fallback()
		const reply = connectError('unauthenticated', 401)
		return route.fulfill({ status: reply.status, json: reply.body })
	})
	await page.locator('.nav-tab[data-nav="my-artists"]').click()

	await expect(page).toHaveURL(/\/welcome/, { timeout: 30_000 })
	expect(await storedSub(page)).toBeNull()
	await expect.poll(() => savedTicketRecords(page)).toBe(0)
	await expect.poll(() => browserSubscribed(page)).toBe(false)
})

test(`@spec ${STORY} "Another fan signs in afterwards"`, async ({
	page,
	context,
}) => {
	await seedSessionOnce(context, FAN_A)
	await mockTicketRpc(page)
	await mockProviderRejectingRenewal(page)
	await openTickets(page)

	await lapse(page)
	await page.reload()
	await expect.poll(() => storedSub(page)).toBeNull()
	await expect.poll(() => savedTicketRecords(page)).toBe(0)
	await page.route('**/*TicketService/List', (route) => route.abort())

	await page.goto('/welcome')
	await pressWelcomeLogin(page)
	await expect.poll(() => storedSub(page), { timeout: 30_000 }).toBe(FAN_SUB)
	await page.goto('/tickets')

	// The screen read what is saved, found nothing, and could not ask the server.
	await expect(
		page.getByRole('heading', { name: 'うまく通信できません' }),
	).toBeVisible({
		timeout: 30_000,
	})
	await expect(ticketCard(page)).toBeHidden()
	await expect(page.locator('tickets-route')).not.toContainText(ARTIST)
})

test(`@spec ${STORY} "Started offline"`, async ({ page, context }) => {
	await seedSessionOnce(context, FAN_A)
	await mockTicketRpc(page)
	await openTickets(page)

	// The connection is gone: neither the provider nor the backend answers.
	await page.route(`${OIDC_AUTHORITY}/**`, (route) => route.abort())
	await page.route('**/liverty_music.rpc.**', (route) => route.abort())
	await lapse(page)
	await page.reload()

	await expect(ticketCard(page)).toContainText(ARTIST, { timeout: 30_000 })
	expect(await storedSub(page)).toBe(FAN_A.sub)
})

test(`@spec ${STORY} "Unfinished checkout"`, async ({ page, context }) => {
	await seedSessionOnce(context, FAN_A)
	await mockTicketRpc(page)
	await mockProviderRejectingRenewal(page)
	await openTickets(page)
	// As the checkout keeps the Checkout it is on (checkout-storage.ts).
	await page.evaluate(() =>
		localStorage.setItem('checkout:event-1', 'checkout-1'),
	)

	await signOutInSettings(page)

	// The browser ends on the app again, as a guest.
	await expect(page).toHaveURL(/\/welcome/, { timeout: 30_000 })
	expect(
		await page.evaluate(() =>
			Object.keys(localStorage).filter((k) => k.startsWith('checkout:')),
		),
	).toEqual([])
})

/** Two tabs of one browser, both showing fan A's ticket. */
async function openTwoTicketTabs(
	context: BrowserContext,
	setUp: (page: Page) => Promise<void>,
): Promise<[Page, Page]> {
	const tabs = [await context.newPage(), await context.newPage()] as const
	for (const tab of tabs) {
		await installAuthMocks(tab)
		await setUp(tab)
		await openTickets(tab)
	}
	return [tabs[0], tabs[1]]
}

test(`@spec ${STORY} "Sign-out in another tab"`, async ({ context }) => {
	await seedSessionOnce(context, FAN_A)
	const [first, second] = await openTwoTicketTabs(context, async (tab) => {
		await mockTicketRpc(tab)
		await mockProviderRejectingRenewal(tab)
	})

	await signOutInSettings(first)

	await expect(ticketCard(second)).toBeHidden({ timeout: 30_000 })
	await expect(second.locator('body')).not.toContainText(ARTIST)
	await expect.poll(() => savedTicketRecords(second)).toBe(0)
	// Nothing the other tab still had under way saves them again.
	// A fixed wait: nothing signals that no late write follows.
	await second.waitForTimeout(2000)
	expect(await savedTicketRecords(second)).toBe(0)
})

test(`@spec ${STORY} "Another account in another tab"`, async ({ context }) => {
	await seedSessionOnce(context, FAN_A)
	let lapsed = false
	const [first, second] = await openTwoTicketTabs(context, async (tab) => {
		await mockTicketRpc(tab)
		await mockProviderRejectingRenewal(tab)
		await tab.route('**/liverty_music.rpc.**', (route) => {
			const token = route.request().headers().authorization
			if (token === `Bearer ${FAN_A.token}`) {
				const reply = connectError('unauthenticated', 401)
				return lapsed
					? route.fulfill({ status: reply.status, json: reply.body })
					: route.fallback()
			}
			// Fan B has no ticket.
			return route.request().url().includes('TicketService/List')
				? route.fulfill({ json: { tickets: [] } })
				: route.fallback()
		})
	})

	// A's session lapses, and B signs in from Welcome in the first tab.
	lapsed = true
	await first.goto('/settings')
	await expect.poll(() => storedSub(first), { timeout: 30_000 }).toBeNull()
	// The tab the rejection reached first sends itself there; one that heard of
	// it from the other tab is loaded again as a guest.
	await first
		.waitForURL(/\/welcome/, { timeout: 5_000 })
		.catch(() => first.goto('/welcome'))
	await pressWelcomeLogin(first)
	await expect.poll(() => storedSub(first), { timeout: 30_000 }).toBe(FAN_SUB)

	await expect(ticketCard(second)).toBeHidden({ timeout: 30_000 })
	// The other tab is B's too: its Tickets screen has B's answer, no ticket.
	await second.bringToFront()
	// B's sign-in loads this tab again at a moment nothing here can see; a click
	// before that is lost with the page it was made on, so it is made again.
	await expect(async () => {
		await second.locator('.nav-tab[data-nav="tickets"]').click()
		await expect(
			second.getByRole('heading', { name: /チケットをゲットして/ }),
		).toBeVisible({ timeout: 5_000 })
	}).toPass({ timeout: 30_000 })
	await expect(second.locator('body')).not.toContainText(ARTIST)
	expect(await storedSub(second)).toBe(FAN_SUB)
})

/** What the test writes under a key, to tell it from what the app writes. */
const SEEDED = '"e2e-seeded"'

function entryName({ name }: DeviceDatum): string {
	return /[:.]$/.test(name) ? `${name}e2e` : name
}

const keyed = (store: 'local' | 'session', cleared: boolean) =>
	DEVICE_DATA.filter(
		(d) =>
			d.store === store &&
			!d.stays === cleared &&
			// The session itself is seeded as a real one.
			d.name !== 'oidc.user:',
	).map(entryName)

// The list in e2e/support/device-data.ts, against what a browser keeps after a
// session is rejected while the app starts. Every other end runs the same
// subscribers of SignedOut.
test('Every end of a session clears the same data', async ({ page }) => {
	await seedRejectedSessionWithTickets(page)
	const cleared = {
		local: keyed('local', true),
		session: keyed('session', true),
	}
	const stays = {
		local: keyed('local', false),
		// The app takes the arrival itself, once, when it reports it.
		session: keyed('session', false).filter(
			(key) => key !== 'analytics:landing-visit',
		),
	}
	await page.evaluate(
		async ({ local, session, value }) => {
			for (const key of local) {
				// Keys the seed of the session already set keep their value.
				if (localStorage.getItem(key) === null) localStorage.setItem(key, value)
			}
			for (const key of session) sessionStorage.setItem(key, value)
			localStorage.setItem('language', 'ja')
			// The app removes an opt-out record it cannot read.
			localStorage.setItem(
				'consent.state',
				'{"version":2,"analytics":false,"sessionReplay":false}',
			)
			const cache = await caches.open('analytics-identity')
			await cache.put('/__analytics__/identity', new Response(value))
			await new Promise<void>((resolve, reject) => {
				const open = indexedDB.open('analytics', 1)
				open.onupgradeneeded = () =>
					open.result.createObjectStore('notification-interactions', {
						keyPath: 'uuid',
					})
				open.onerror = () => reject(open.error)
				open.onsuccess = () => {
					const tx = open.result.transaction(
						'notification-interactions',
						'readwrite',
					)
					tx.objectStore('notification-interactions').put({ uuid: 'e2e' })
					tx.oncomplete = () => {
						open.result.close()
						resolve()
					}
				}
			})
		},
		{
			local: [...cleared.local, ...stays.local],
			session: [...cleared.session, ...stays.session],
			value: SEEDED,
		},
	)

	await page.goto('/tickets')

	await expect
		.poll(() => page.evaluate((key) => localStorage.getItem(key), SESSION_KEY))
		.toBeNull()
	const left = () =>
		page.evaluate(
			async ({ local, session, value }) => {
				const interactions = await new Promise<number>((resolve, reject) => {
					const open = indexedDB.open('analytics', 1)
					open.onerror = () => reject(open.error)
					open.onsuccess = () => {
						const count = open.result
							.transaction('notification-interactions')
							.objectStore('notification-interactions')
							.count()
						count.onsuccess = () => {
							open.result.close()
							resolve(count.result)
						}
					}
				})
				return [
					...local.filter((k) => localStorage.getItem(k) === value),
					...session.filter((k) => sessionStorage.getItem(k) === value),
					...((await caches.match('/__analytics__/identity', {
						cacheName: 'analytics-identity',
					}))
						? ['analytics-identity']
						: []),
					...(interactions > 0 ? ['analytics'] : []),
				]
			},
			{ ...cleared, value: SEEDED },
		)
	await expect.poll(left).toEqual([])
	await expect.poll(() => savedTicketRecords(page)).toBe(0)
	const gone = await page.evaluate(
		({ local, session }) => [
			...local.filter((k) => localStorage.getItem(k) === null),
			...session.filter((k) => sessionStorage.getItem(k) === null),
		],
		stays,
	)
	expect(gone).toEqual([])
})

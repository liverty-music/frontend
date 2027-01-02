import { installAuthMocks, OIDC_AUTHORITY } from '../support/auth-mocks'
import { concertWire } from '../support/concert-wire'
import { fakeId } from '../support/fake-id'
import {
	callsOf,
	connectError,
	FAN_EMAIL,
	FAN_SUB,
	mockFanRpc,
	mockIdentityProvider,
	type RpcCall,
	type RpcReply,
	seedSignedIn,
} from '../support/fan-auth'
import { enableAnalytics, named, recordPostHog } from '../support/posthog'
import { QUEST_ARTISTS, questGroups } from '../support/quest'
import { expect, type Page, test } from '../support/test'
import { pressWelcomeLogin } from '../support/welcome-login'

// The first page load compiles the app on the dev server; allow for it.
test.describe.configure({ timeout: 60_000 })

/**
 * The story of a guest's data (follows with hype, home area) kept on the
 * device during onboarding and merged into the account on sign-up, or on the
 * next authenticated start when a merge was left unfinished. The backend and
 * the identity provider are mocked; RPC calls are recorded.
 */

const STORY = 'stories/merge-guest-data-on-signup'
const USER_ID = '00000000-0000-4000-8000-c00000000001'

const A = { id: fakeId('merge-artist-a'), name: 'Artist A', mbid: '' }
const B = { id: fakeId('merge-artist-b'), name: 'Artist B', mbid: '' }

type Hype = 'watch' | 'home' | 'nearby' | 'away'
type Entry = { artist: typeof A; hype?: Hype }

const USER = {
	user: {
		id: { value: USER_ID },
		email: { value: FAN_EMAIL },
		preferredLanguage: 'ja',
		home: { countryCode: 'JP', level1: 'JP-13' },
	},
}

/**
 * Seed the device once (not on every load of the test's pages): the guest
 * follow queue and any other localStorage entries.
 */
async function seedOnce(
	page: Page,
	entries: Entry[],
	extra: Record<string, string> = {},
): Promise<void> {
	await page.context().addInitScript(
		({ entries, extra }) => {
			if (localStorage.getItem('__e2e_seeded')) return
			localStorage.setItem('__e2e_seeded', '1')
			localStorage.setItem('onboarding.celebrationShown', '1')
			localStorage.setItem('onboarding.helpSeen:discovery', '1')
			localStorage.setItem('onboarding.helpSeen:my-artists', '1')
			localStorage.setItem('guest.followedArtists', JSON.stringify(entries))
			for (const [k, v] of Object.entries(extra)) localStorage.setItem(k, v)
		},
		{ entries, extra },
	)
}

function storage(page: Page, key: string): Promise<string | null> {
	return page.evaluate((k) => localStorage.getItem(k), key)
}

async function guestQueue(page: Page): Promise<Entry[]> {
	return JSON.parse((await storage(page, 'guest.followedArtists')) ?? '[]')
}

/**
 * The artists Follow was called for, in first-call order. A failed call is
 * retried by the transport, so an artist appears once however often it was
 * tried.
 */
function followedIds(calls: RpcCall[]): string[] {
	return [
		...new Set(
			callsOf(calls, 'FollowService/Follow').map(
				(c) => (c.body.artistId as { value: string }).value,
			),
		),
	]
}

function hypeCalls(calls: RpcCall[]): [string, string][] {
	return callsOf(calls, 'FollowService/SetHype').map((c) => [
		(c.body.artistId as { value: string }).value,
		c.body.hype as string,
	])
}

/**
 * Sign up from the My Artists sign-up card as a guest and wait until the app
 * leaves the callback.
 */
async function signUpFromMyArtists(page: Page): Promise<void> {
	await mockIdentityProvider(page)
	await page.goto('/my-artists')
	await page
		.locator('.prompt-card[data-kind="sign_up"] .prompt-card-action')
		.click({ timeout: 20_000 })
	await expect(page).toHaveURL(/\/timetable/, { timeout: 20_000 })
}

test.describe('boot reconciliation of unmerged guest data', () => {
	test(`@spec ${STORY} "Leftover guest data migrated on first authenticated boot"`, async ({
		page,
	}) => {
		await seedOnce(
			page,
			[
				{ artist: A, hype: 'nearby' },
				{ artist: B, hype: 'nearby' },
			],
			{
				onboardingComplete: 'true',
			},
		)
		await page
			.context()
			.addInitScript(seedSignedIn, { sub: FAN_SUB, email: FAN_EMAIL })
		const calls = await mockFanRpc(page, { 'UserService/Get': USER })

		await page.goto('/my-artists')

		await expect
			.poll(() => storage(page, `guestMerged:${USER_ID}`), { timeout: 20_000 })
			.toBe('1')
		expect(followedIds(calls).sort()).toEqual([A.id, B.id].sort())
		expect(await guestQueue(page)).toEqual([])
	})

	test(`@spec ${STORY} "Reconciliation does not resurrect reverted state"`, async ({
		page,
	}) => {
		// Merged before, but the queue was never cleared; the fan has unfollowed
		// both artists since.
		await seedOnce(
			page,
			[
				{ artist: A, hype: 'nearby' },
				{ artist: B, hype: 'nearby' },
			],
			{ onboardingComplete: 'true', [`guestMerged:${USER_ID}`]: '1' },
		)
		await page
			.context()
			.addInitScript(seedSignedIn, { sub: FAN_SUB, email: FAN_EMAIL })
		const calls = await mockFanRpc(page, { 'UserService/Get': USER })

		await page.goto('/my-artists')

		await expect.poll(() => guestQueue(page), { timeout: 20_000 }).toEqual([])
		expect(followedIds(calls)).toEqual([])
		expect(hypeCalls(calls)).toEqual([])
	})
})

test.describe('data merge on authentication', () => {
	test(`@spec ${STORY} "Successful data merge"`, async ({ page }) => {
		await seedOnce(
			page,
			[
				{ artist: A, hype: 'nearby' },
				{ artist: B, hype: 'away' },
			],
			{ onboardingComplete: 'true', 'guest.home': 'JP-27', language: 'ja' },
		)
		const calls = await mockFanRpc(page, {
			// No User yet for this identity: sign-up creates it.
			'UserService/Get': () => connectError('not_found', 404),
			'UserService/Create': USER,
		})

		await signUpFromMyArtists(page)

		const [create] = callsOf(calls, 'UserService/Create')
		expect(create?.body).toMatchObject({
			email: { value: FAN_EMAIL },
			preferredLanguage: 'ja',
			home: { countryCode: 'JP', level1: 'JP-27' },
		})
		// The guest home/language slice is cleared once the account exists.
		await expect.poll(() => storage(page, 'guest.home')).toBeNull()
		// GuestMigrationRequested: the follow store follows each artist (and
		// sets the non-default hype), then clears its own queue.
		await expect
			.poll(() => followedIds(calls).sort(), { timeout: 20_000 })
			.toEqual([A.id, B.id].sort())
		await expect
			.poll(() => hypeCalls(calls))
			.toEqual([[B.id, 'HYPE_TYPE_AWAY']])
		await expect.poll(() => guestQueue(page)).toEqual([])
		// Create follows the Get that found no User.
		const getIndex = calls.findIndex((c) => c.method === 'UserService/Get')
		const createIndex = calls.findIndex(
			(c) => c.method === 'UserService/Create',
		)
		expect(createIndex).toBeGreaterThan(getIndex)
	})

	test(`@spec ${STORY} "Guest with five follows signs up"`, async ({
		page,
	}) => {
		const artists = ['1', '2', '3', '4', '5'].map((n) => ({
			id: fakeId(`merge-five-${n}`),
			name: `Artist ${n}`,
			mbid: '',
		}))
		await seedOnce(
			page,
			artists.map((artist) => ({ artist })),
			{ onboardingComplete: 'true', 'guest.home': 'JP-13', language: 'ja' },
		)
		await mockFanRpc(page, {
			'UserService/Get': () => connectError('not_found', 404),
			'UserService/Create': USER,
		})
		await enableAnalytics(page)
		const events = await recordPostHog(page)

		await signUpFromMyArtists(page)

		await expect
			.poll(() => named(events, 'guest.follows.merged'), { timeout: 20_000 })
			.toHaveLength(1)
		const [merged] = named(events, 'guest.follows.merged')
		expect(merged.properties).toMatchObject({
			merged_count: 5,
			// Sent for the new account.
			distinct_id: USER_ID,
		})
	})

	test(`@spec ${STORY} "Merge progress indication"`, async ({ page }) => {
		await seedOnce(page, [{ artist: A, hype: 'nearby' }], {
			onboardingComplete: 'true',
			'guest.home': 'JP-13',
		})
		let releaseUser: () => void = () => {}
		const userGate = new Promise<void>((r) => {
			releaseUser = r
		})
		const calls = await mockFanRpc(page, {
			// No User yet: sign-up creates it, and Create is held.
			'UserService/Get': () => connectError('not_found', 404),
			'UserService/Create': async () => {
				await userGate
				return { body: USER }
			},
			// Follow migration never finishes: it must not hold navigation.
			'FollowService/Follow': () => new Promise(() => {}),
		})
		await mockIdentityProvider(page)
		await page.goto('/my-artists')
		await page
			.locator('.prompt-card[data-kind="sign_up"] .prompt-card-action')
			.click({ timeout: 20_000 })

		// Until Create completes the sign-in callback screen shows the loading
		// indicator and does not navigate.
		await expect
			.poll(() => callsOf(calls, 'UserService/Create').length, {
				timeout: 20_000,
			})
			.toBeGreaterThan(0)
		await expect(page.getByRole('status', { name: '読み込み中' })).toBeVisible()
		// eslint-disable-next-line playwright/no-wait-for-timeout -- checks that the screen stays on the callback over time
		await page.waitForTimeout(1000)
		await expect(page).toHaveURL(/\/auth\/callback/)
		await expect(page.getByRole('status', { name: '読み込み中' })).toBeVisible()

		releaseUser()
		await expect(page).toHaveURL(/\/timetable/, { timeout: 20_000 })
		// Navigated while the follow migration is still in flight.
		await expect
			.poll(() => callsOf(calls, 'FollowService/Follow').length)
			.toBeGreaterThan(0)
	})
})

/** Pick a hype level on the n-th artist row of My Artists. */
async function _setHypeOnRow(page: Page, row: number, hype: Hype) {
	const radios = page
		.locator('[data-artist-rows] .artist-row')
		.nth(row)
		.locator('input[type="radio"]')
	await expect(radios.first()).toBeAttached({ timeout: 20_000 })
	await page.evaluate(
		({ row, hype }) => {
			const tr = document.querySelectorAll('[data-artist-rows] .artist-row')[
				row
			]
			const dots = [...tr.querySelectorAll('.hype-dot')]
			const index = dots.findIndex(
				(d) => (d as HTMLElement).dataset.level === hype,
			)
			const radio = tr.querySelectorAll<HTMLInputElement>(
				'input[type="radio"]',
			)[index]
			radio.dispatchEvent(new Event('change', { bubbles: true }))
		},
		{ row, hype },
	)
}

/** Follow an artist from Discover's search and wait until the follow is saved. */
async function followBySearch(page: Page, name: string): Promise<void> {
	await page.bringToFront()
	await page.locator('.search-input').fill(name)
	await page
		.locator('.result-item', { hasText: name })
		.click({ timeout: 20_000 })
	await expect
		.poll(async () => (await guestQueue(page)).map((f) => f.artist.name))
		.toContain(name)
}

test(`@spec ${STORY} "Two tabs follow"`, async ({ context }) => {
	const artists = [A, B]
	await context.addInitScript(() => {
		localStorage.setItem('onboardingComplete', 'true')
		localStorage.setItem('onboarding.celebrationShown', '1')
		localStorage.setItem('onboarding.helpSeen:discovery', '1')
		localStorage.setItem('pwa.installed', 'true')
		localStorage.setItem('language', 'en')
	})
	// Each tab finds one of the two artists by searching for it.
	await context.route('**/liverty_music.rpc.**', (route) => {
		const url = route.request().url()
		if (!url.includes('ArtistService/Search')) {
			return route.fulfill({ json: {} })
		}
		const { query } = JSON.parse(route.request().postData() ?? '{}')
		return route.fulfill({
			json: {
				artists: artists
					.filter((a) => a.name === query)
					.map((a) => ({ id: { value: a.id }, name: { value: a.name } })),
			},
		})
	})
	const first = await context.newPage()
	const second = await context.newPage()
	await first.goto('/discovery')
	await second.goto('/discovery')

	await followBySearch(first, A.name)
	await followBySearch(second, B.name)

	for (const tab of [first, second]) {
		await expect
			.poll(async () => (await guestQueue(tab)).map((f) => f.artist.id).sort())
			.toEqual([A.id, B.id].sort())
	}
	// The first tab shows both, and keeps showing what the other one saves
	// without a reload.
	const rows = first.locator('[data-artist-rows] .artist-row')
	await first.bringToFront()
	await first.locator('.nav-tab[data-nav="my-artists"]').click()
	await expect(rows).toHaveCount(2)
	await second.bringToFront()
	await second.locator('.nav-tab[data-nav="my-artists"]').click()
	await expect(second.locator('[data-artist-rows] .artist-row')).toHaveCount(2)
})

const FIVE = ['1', '2', '3', '4', '5'].map((n) => ({
	id: fakeId(`merge-account-load-${n}`),
	name: `Artist ${n}`,
	mbid: '',
}))
const FIVE_IDS = FIVE.map((a) => a.id).sort()

/** A guest with five follows and a home area. */
function seedGuestWithFiveFollows(page: Page): Promise<void> {
	return seedOnce(
		page,
		FIVE.map((artist) => ({ artist })),
		{ onboardingComplete: 'true', 'guest.home': 'JP-27', language: 'ja' },
	)
}

/** What a screen that needs the account shows while it cannot be used. */
const accountError = (page: Page) => page.getByTestId('account-error')

test(`@spec ${STORY} "Sign-out from an account that cannot be created"`, async ({
	page,
}) => {
	await seedGuestWithFiveFollows(page)
	// The first identity's User cannot be created; the other one's exists.
	let otherAccount = false
	const calls = await mockFanRpc(page, {
		'UserService/Get': () =>
			otherAccount ? { body: USER } : connectError('not_found', 404),
		'UserService/Create': () => connectError('already_exists', 409),
	})
	await page.route(`${OIDC_AUTHORITY}/oidc/v1/end_session**`, (route) => {
		const url = new URL(route.request().url())
		return route.fulfill({
			status: 302,
			headers: {
				location: url.searchParams.get('post_logout_redirect_uri') ?? '',
			},
		})
	})
	await mockIdentityProvider(page)
	await page.goto('/my-artists')
	await page
		.locator('.prompt-card[data-kind="sign_up"] .prompt-card-action')
		.click({ timeout: 20_000 })

	// @spec components/infrastructure/fan/web/global/error-messages "Signing out"
	await page.getByTestId('account-error-sign-out').click({ timeout: 30_000 })
	// The identity provider returns to the app as a guest.
	await expect(page).toHaveURL(/\/welcome/, { timeout: 30_000 })
	await expect(accountError(page)).toBeHidden()
	expect(await guestQueue(page)).toHaveLength(5)
	expect(followedIds(calls)).toEqual([])

	otherAccount = true
	await page.goto('/welcome')
	await pressWelcomeLogin(page)

	await expect
		.poll(() => followedIds(calls).sort(), { timeout: 30_000 })
		.toEqual(FIVE_IDS)
	await expect.poll(() => guestQueue(page)).toEqual([])
})

test(`@spec ${STORY} "Account loaded at the second try"`, async ({ page }) => {
	await seedGuestWithFiveFollows(page)
	let serverDown = true
	const calls = await mockFanRpc(page, {
		'UserService/Get': () =>
			serverDown
				? connectError('unavailable', 503)
				: connectError('not_found', 404),
		'UserService/Create': USER,
	})
	await mockIdentityProvider(page)
	await page.goto('/my-artists')
	await page
		.locator('.prompt-card[data-kind="sign_up"] .prompt-card-action')
		.click({ timeout: 20_000 })

	await expect(page.getByTestId('page-error-retry')).toBeVisible({
		timeout: 30_000,
	})
	expect(followedIds(calls)).toEqual([])
	expect(await guestQueue(page)).toHaveLength(5)
	expect(await storage(page, 'guest.home')).toBe('JP-27')

	serverDown = false
	await page.getByTestId('page-error-retry').click()

	await expect
		.poll(() => followedIds(calls).sort(), { timeout: 30_000 })
		.toEqual(FIVE_IDS)
	await expect.poll(() => guestQueue(page)).toEqual([])
	await expect(accountError(page)).toBeHidden()
	expect(callsOf(calls, 'UserService/Create')[0]?.body).toMatchObject({
		home: { countryCode: 'JP', level1: 'JP-27' },
	})
})

test(`@spec ${STORY} "Loaded again later"`, async ({ page }) => {
	await seedGuestWithFiveFollows(page)
	const calls = await mockFanRpc(page, {
		'UserService/Get': () => connectError('not_found', 404),
		'UserService/Create': USER,
	})
	await enableAnalytics(page)
	const events = await recordPostHog(page)
	await signUpFromMyArtists(page)
	await expect
		.poll(() => named(events, 'guest.follows.merged'), { timeout: 20_000 })
		.toHaveLength(1)
	const reads = callsOf(calls, 'UserService/Get').length
	const follows = callsOf(calls, 'FollowService/Follow').length

	// Settings, reached without a reload, reads the User again.
	await page.locator('action-menu .action-menu-toggle').click()
	await page.locator('action-menu .fab-item', { hasText: '設定' }).click()
	await expect
		.poll(() => callsOf(calls, 'UserService/Get').length)
		.toBeGreaterThan(reads)
	// eslint-disable-next-line playwright/no-wait-for-timeout -- nothing signals that no merge follows
	await page.waitForTimeout(2000)

	expect(callsOf(calls, 'FollowService/Follow')).toHaveLength(follows)
	expect(named(events, 'guest.follows.merged')).toHaveLength(1)
})

test(`@spec ${STORY} "Merged in the meantime"`, async ({ context }) => {
	const older = await context.newPage()
	const signingUp = await context.newPage()
	const answers = {
		'UserService/Get': () => connectError('not_found', 404),
		'UserService/Create': USER,
	}
	for (const tab of [older, signingUp]) await installAuthMocks(tab)
	await seedGuestWithFiveFollows(older)
	const olderCalls = await mockFanRpc(older, { 'UserService/Get': USER })
	const calls = await mockFanRpc(signingUp, answers)
	await older.goto('/my-artists')
	await expect(older.locator('[data-artist-rows] .artist-row')).toHaveCount(5, {
		timeout: 30_000,
	})

	await signingUp.bringToFront()
	await signUpFromMyArtists(signingUp)
	// Every tab loads the account, and one of them merges.
	await expect
		.poll(() => followedIds([...calls, ...olderCalls]).sort(), {
			timeout: 30_000,
		})
		.toEqual(FIVE_IDS)
	await expect.poll(() => guestQueue(signingUp)).toEqual([])

	// The older tab goes on as the account, and its follows are not a guest's.
	await older.bringToFront()
	await expect
		.poll(() => callsOf(olderCalls, 'UserService/Get').length, {
			timeout: 30_000,
		})
		.toBeGreaterThan(0)
	// A fixed wait: nothing signals that no late write follows.
	await older.waitForTimeout(2000)
	expect(await guestQueue(older)).toEqual([])
})

/** A guest who follows the five artists of `questGroups`. */
function seedGuestOfQuestArtists(page: Page): Promise<void> {
	return seedOnce(
		page,
		QUEST_ARTISTS.map((artist) => ({ artist })),
		{ onboardingComplete: 'true', 'guest.home': 'JP-27', language: 'ja' },
	)
}

/** A server that lists the follows it was sent, and concerts once it has all. */
function serverOfFollows(calls: () => RpcCall[]) {
	const followed = () => {
		const ids = followedIds(calls())
		return QUEST_ARTISTS.filter((artist) => ids.includes(artist.id))
	}
	return {
		follows: (): RpcReply => ({
			body: {
				artists: followed().map(({ id, name }) => ({
					artist: { id: { value: id }, name: { value: name } },
					hype: 'HYPE_TYPE_NEARBY',
				})),
			},
		}),
		concerts: (): RpcReply => ({
			body:
				followed().length === QUEST_ARTISTS.length
					? concertWire({ groups: questGroups(3) })
					: {},
		}),
	}
}

/** Follow answers late enough for the Timetable to read its list before. */
const slowFollow = async (): Promise<RpcReply> => {
	await new Promise((done) => setTimeout(done, 300))
	return { body: {} }
}

test('@spec components/infrastructure/fan/web/route/timetable "A merge of guest follows ends"', async ({
	page,
}) => {
	await seedGuestOfQuestArtists(page)
	const server = serverOfFollows(() => calls)
	const calls: RpcCall[] = await mockFanRpc(page, {
		'UserService/Get': USER,
		'FollowService/Follow': slowFollow,
		'FollowService/List': server.follows,
		'ConcertService/ListFollowed': server.concerts,
	})

	await signUpFromMyArtists(page)

	await expect(page.locator('timetable-grid concert-card').first()).toBeVisible(
		{ timeout: 20_000 },
	)
})

test('trying again on the Timetable loads the account, the merged follows and their concerts', async ({
	page,
}) => {
	await seedGuestOfQuestArtists(page)
	let serverDown = true
	const server = serverOfFollows(() => calls)
	const unlessDown = (answer: () => RpcReply) => (): RpcReply =>
		serverDown ? connectError('unavailable', 503) : answer()
	const calls: RpcCall[] = await mockFanRpc(page, {
		'UserService/Get': unlessDown(() => ({ body: USER })),
		'FollowService/Follow': slowFollow,
		'FollowService/List': unlessDown(server.follows),
		'ConcertService/ListFollowed': unlessDown(server.concerts),
	})
	await mockIdentityProvider(page)
	await page.goto('/my-artists')
	await page
		.locator('.prompt-card[data-kind="sign_up"] .prompt-card-action')
		.click({ timeout: 20_000 })
	await expect(page).toHaveURL(/\/timetable/, { timeout: 30_000 })
	await expect(page.getByTestId('page-error-retry')).toBeVisible({
		timeout: 30_000,
	})
	// One page error for the account and the concerts.
	await expect(page.locator('page-error')).toHaveCount(1)

	serverDown = false
	await page.getByTestId('page-error-retry').click()

	await expect(accountError(page)).toBeHidden()
	await expect(page.locator('timetable-grid concert-card').first()).toBeVisible(
		{ timeout: 20_000 },
	)
	await expect(page).toHaveURL(/\/timetable/)
})

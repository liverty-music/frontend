import { concertWire } from '../support/concert-wire'
import { fakeId } from '../support/fake-id'
import {
	callsOf,
	connectError,
	FAN_EMAIL,
	FAN_SUB,
	mockFanRpc,
	mockIdentityProvider,
	seedSignedIn,
} from '../support/fan-auth'
import {
	fab,
	openShell,
	seedSignedInFan,
	settle,
	tapTab,
} from '../support/fan-shell'
import { flowShot } from '../support/flow-shot'
import { expect, type Page, test } from '../support/test'

/**
 * A fan puts a name of their own choosing on the images they share: as a guest,
 * through sign-up, on another device and from Settings. The backend and the
 * identity provider are mocked. What an image says is read from the calls that
 * draw it, and its line at the top is the one the app's name stands on.
 */

// The first page load compiles the app on the dev server; allow for it.
test.describe.configure({ timeout: 120_000 })
test.use({ viewport: { width: 390, height: 844 }, locale: 'ja-JP' })

const STORY = 'stories/put-my-name-on-shared-images'

const ARTISTS = ['YOASOBI', 'Vaundy'].map((name, i) => ({
	id: fakeId(`name-story-${i}`),
	name,
}))

const artistWire = ARTISTS.map((a) => ({
	id: { value: a.id },
	name: { value: a.name },
	mbid: { value: '' },
}))

const follows = {
	artists: artistWire.map((artist) => ({
		artist,
		hype: 'HYPE_TYPE_AWAY',
	})),
}

const account = (displayName?: string) => ({
	id: { value: FAN_SUB },
	email: { value: FAN_EMAIL },
	emailVerified: true,
	home: { countryCode: 'JP', level1: 'JP-13' },
	...(displayName ? { displayName: { value: displayName } } : {}),
})

/**
 * Keep what the canvas writes, and replace the share sheet, which is the
 * system's, with one that accepts the files. Self-contained: Playwright
 * serializes it.
 */
function watchImages(): void {
	const drawn: { text: string; y: number }[] = []
	Object.assign(window, { drawn })
	const fillText = CanvasRenderingContext2D.prototype.fillText
	CanvasRenderingContext2D.prototype.fillText = function (text, x, y, max) {
		drawn.push({ text, y })
		fillText.call(this, text, x, y, max)
	}
	navigator.canShare = () => true
	navigator.share = async () => {}
}

/** A guest who follows two artists, seeded once. */
function seedGuest(): void {
	localStorage.setItem('language', 'ja')
	localStorage.setItem('pwa.installed', 'true')
	for (const screen of ['discovery', 'timetable', 'my-artists']) {
		localStorage.setItem(`onboarding.helpSeen:${screen}`, '1')
	}
	localStorage.setItem('ui.notificationPromptDismissed', 'true')
	if (localStorage.getItem('__e2e_seeded')) return
	localStorage.setItem('__e2e_seeded', '1')
	localStorage.setItem('onboardingComplete', 'true')
	localStorage.setItem('guest.home', 'JP-13')
}

/** The texts on the line of the app's name in every image drawn so far. */
const topLines = (page: Page) =>
	page.evaluate(() => {
		const { drawn } = window as unknown as {
			drawn: { text: string; y: number }[]
		}
		const line = drawn.find((d) => d.text === 'LIVERTY MUSIC')?.y
		return drawn.filter((d) => d.y === line).map((d) => d.text)
	})

/** Open the Tier view and wait until its image can be shared. */
async function openTierView(page: Page): Promise<void> {
	await page.goto('/my-artists?view=tier')
	await expect(page.getByTestId('tier-share')).toBeEnabled({ timeout: 30_000 })
}

async function guestBackend(page: Page) {
	let displayName: string | undefined
	let registered = false
	const calls = await mockFanRpc(page, {
		'ArtistService/ListTop': { artists: artistWire },
		'FollowService/List': follows,
		'UserService/Get': () =>
			registered
				? { body: { user: account(displayName) } }
				: connectError('not_found', 404),
		'UserService/Create': (body) => {
			registered = true
			displayName = (body.displayName as { value: string } | undefined)?.value
			return { body: { user: account(displayName) } }
		},
	})
	await mockIdentityProvider(page)
	return { calls, displayName: () => displayName }
}

/** A guest's two follows, made in the app. */
async function followAsGuest(page: Page): Promise<void> {
	await page.context().addInitScript((artists) => {
		if (localStorage.getItem('__e2e_follows')) return
		localStorage.setItem('__e2e_follows', '1')
		localStorage.setItem(
			'guest.followedArtists',
			JSON.stringify(
				artists.map((artist) => ({
					artist: { ...artist, mbid: '' },
					hype: 'away',
					hypeSetBy: 'user',
				})),
			),
		)
	}, ARTISTS)
}

async function signUpFromSettings(page: Page): Promise<void> {
	await page.goto('/settings')
	await page.getByTestId('settings-sign-up').click({ timeout: 20_000 })
	// Back from hosted login, the account is made and the Timetable opens.
	await expect(page).toHaveURL(/\/timetable/, { timeout: 30_000 })
}

test(
	`@spec ${STORY} "From guest to account"`,
	{ tag: '@flow' },
	async ({ page, browser }) => {
		await page.context().addInitScript(watchImages)
		await page.context().addInitScript(seedGuest)
		await followAsGuest(page)
		const backend = await guestBackend(page)

		await openTierView(page)
		await page.getByTestId('tier-display-name').click()
		await page.getByTestId('display-name-input').fill('りん')
		await flowShot(page, 'Tier view: a guest names the image')
		await page.getByTestId('display-name-save').click()
		await expect.poll(() => topLines(page)).toContain('りん')
		await expect(page.getByTestId('tier-share')).toBeEnabled()
		await flowShot(page, 'Tier view: the name on the image')
		await page.getByTestId('tier-share').click()

		await signUpFromSettings(page)
		expect(backend.displayName()).toBe('りん')
		expect(
			await page.evaluate(() => localStorage.getItem('guest.displayName')),
		).toBeNull()

		// Another device: nothing of the guest's, only the account.
		const other = await browser.newContext()
		await other.addInitScript(watchImages)
		await other.addInitScript(seedSignedIn, { sub: FAN_SUB, email: FAN_EMAIL })
		const device = await other.newPage()
		await mockFanRpc(device, {
			'FollowService/List': follows,
			'UserService/Get': { user: account(backend.displayName()) },
		})
		await openTierView(device)
		await expect.poll(() => topLines(device)).toContain('りん')
		await flowShot(device, 'Another device: the same name')
		await other.close()
	},
)

test(
	`@spec ${STORY} "Changed in Settings"`,
	{ tag: '@flow' },
	async ({ page }) => {
		const day = new Date()
		// In December the live lineup shows next year.
		const first =
			day.getMonth() === 11 ? new Date(day.getFullYear() + 1, 0, 10) : day
		first.setDate(first.getDate() + 1)
		const date = {
			year: first.getFullYear(),
			month: first.getMonth() + 1,
			day: first.getDate(),
		}
		const concertId = fakeId('name-story-concert')
		let displayName = 'りん'
		await page.context().addInitScript(watchImages)
		await seedSignedInFan(
			page,
			{ language: 'ja' },
			{
				'UserService/Get': () => ({ body: { user: account(displayName) } }),
				'UserService/SetDisplayName': (body) => {
					displayName = (body.displayName as { value: string }).value
					return { body: { user: account(displayName) } }
				},
				'FollowService/List': follows,
				'ConcertService/ListFollowed': concertWire({
					groups: [
						{
							date: { value: date },
							home: [
								{
									id: { value: concertId },
									performers: [artistWire[0]],
									series: { title: { value: 'Tour' } },
									localDate: { value: date },
									venue: {
										name: { value: '日本武道館' },
										adminArea: { value: 'JP-13' },
									},
								},
							],
							nearby: [],
							away: [],
						},
					],
				}),
				'TicketJourneyService/List': {
					journeys: [
						{
							userId: { value: FAN_SUB },
							eventId: { value: concertId },
							status: 'TICKET_JOURNEY_STATUS_PAID',
						},
					],
				},
			},
		)

		await openShell(page, '/settings')
		await page.getByTestId('settings-display-name').click()
		await expect(page.getByTestId('display-name-input')).toHaveValue('りん')
		await page.getByTestId('display-name-input').fill('Rin')
		await page.getByTestId('display-name-save').click()
		await expect(page.getByTestId('settings-display-name')).toContainText('Rin')
		await flowShot(page, 'Settings: the new name')

		await tapTab(page, 'timetable')
		await expect(page.locator('concert-card').first()).toBeVisible()
		await fab(page).click()
		await settle(page, 'action-menu')
		await page.locator('action-menu .fab-item[data-action-id="share"]').click()
		const preview = page.getByTestId('share-preview')
		await expect(preview).toHaveAttribute('data-state', 'ready', {
			timeout: 15_000,
		})
		await expect(preview.locator('img')).toHaveCount(2)
		await flowShot(page, 'Share preview: both images with the new name')

		const lines = await topLines(page)
		expect(lines.filter((text) => text === 'Rin')).toHaveLength(2)
		expect(lines).not.toContain('りん')
	},
)

test(
	`@spec ${STORY} "Sign-up and share"`,
	{ tag: '@flow' },
	async ({ page }) => {
		await page.context().addInitScript(watchImages)
		await page.context().addInitScript(seedGuest)
		await followAsGuest(page)
		const { calls } = await guestBackend(page)

		await signUpFromSettings(page)
		// Sign-up asked the fan nothing in the app, and sent no name for them.
		const [create] = callsOf(calls, 'UserService/Create')
		expect(create.body).not.toHaveProperty('displayName')
		expect(create.body).not.toHaveProperty('fullName')
		await expect(page.locator('input[type="text"]:visible')).toHaveCount(0)

		await openTierView(page)
		await expect(page.locator('input:visible')).toHaveCount(0)
		await page.getByTestId('tier-share').click()

		await expect.poll(() => topLines(page)).toContain('LIVERTY MUSIC')
		expect(new Set(await topLines(page))).toEqual(new Set(['LIVERTY MUSIC']))
		expect(callsOf(calls, 'UserService/Update')).toEqual([])
		await flowShot(page, 'Tier view: shared without a name')
	},
)

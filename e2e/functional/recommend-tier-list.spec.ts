import { concertWire } from '../support/concert-wire'
import { fakeId } from '../support/fake-id'
import { tapTab } from '../support/fan-shell'
import { flowShot } from '../support/flow-shot'
import { enableAnalytics, named, recordPostHog } from '../support/posthog'
import { expect, type Page, test } from '../support/test'
import { leaveOpening } from '../support/welcome-screens'

/**
 * A guest spreads the app with their tier list: from Welcome to the share
 * sheet without an account, and the friend who opens the shared address starts
 * the same way. The backend is mocked; the share sheet, which is the system's,
 * is replaced by one that keeps what it gets.
 */

// The first page load compiles the app on the dev server; allow for it.
test.describe.configure({ timeout: 120_000 })
test.use({ viewport: { width: 390, height: 844 }, locale: 'ja-JP' })

const STORY = 'stories/recommend-liverty-music-to-a-friend'
const GUIDE = '遠征してでも会いたいアーティストはAWAY へ！'

/** The words of the guide moment on screen, as a screen reader hears them. */
const guideLine = (page: Page) =>
	page.locator('guide-screen tutorial-rig .visually-hidden')

const ARTISTS = [
	'YOASOBI',
	'Vaundy',
	'King Gnu',
	'ずっと真夜中でいいのに。',
	'ヨルシカ',
	'sumika',
].map((name, i) => ({ id: fakeId(`tier-story-${i}`), name }))

/** One concert in Tokyo for each of the artists, a month from now. */
function concertsOf(ids: string[]) {
	const day = new Date()
	day.setDate(day.getDate() + 30)
	const date = {
		year: day.getFullYear(),
		month: day.getMonth() + 1,
		day: day.getDate(),
	}
	return concertWire({
		groups: [
			{
				date: { value: date },
				home: ids.map((id) => ({
					id: { value: fakeId(`concert-${id}`) },
					performers: [
						{
							id: { value: id },
							name: { value: ARTISTS.find((a) => a.id === id)?.name ?? '' },
						},
					],
					series: { title: { value: 'Tour' } },
					localDate: { value: date },
					venue: {
						name: { value: '日本武道館' },
						adminArea: { value: 'JP-13' },
					},
				})),
				nearby: [],
				away: [],
			},
		],
	})
}

async function mockBackend(page: Page): Promise<void> {
	await page.route('**/liverty_music.rpc.**', (route) => {
		const url = route.request().url()
		const body = route.request().postData() ?? ''
		const json = (answer: unknown) =>
			route.fulfill({
				status: 200,
				contentType: 'application/json',
				body: JSON.stringify(answer),
			})
		if (url.includes('ArtistService/ListTop')) {
			return json({
				artists: ARTISTS.map((a) => ({
					id: { value: a.id },
					name: { value: a.name },
					mbid: { value: '' },
				})),
			})
		}
		// The followed artists' concerts. Welcome asks for its preview artists,
		// gets none, and shows its buttons without the demo.
		if (url.includes('ConcertService/ListByArtists')) {
			const asked = ARTISTS.map((a) => a.id).filter((id) => body.includes(id))
			return json(asked.length > 0 ? concertsOf(asked) : {})
		}
		return json({})
	})
}

/** The centre of an artist bubble on the page. */
function bubble(page: Page): Promise<{ x: number; y: number } | null> {
	return page.evaluate(() => {
		const el = document.querySelector('artist-bubbles') as HTMLElement & {
			$au: Record<string, { viewModel: unknown }>
		}
		const vm = el.$au['au:resource:custom-element'].viewModel as {
			physics: {
				getBubbles(): {
					artist: { id: string }
					isFadingOut?: boolean
					body: { position: { x: number; y: number } }
				}[]
			}
			canvas: HTMLCanvasElement
		}
		const canvas = vm.canvas.getBoundingClientRect()
		const found = vm.physics
			.getBubbles()
			.find((b) => !b.isFadingOut && !b.artist.id.startsWith('__ghost__'))
		return found
			? {
					x: canvas.x + found.body.position.x,
					y: canvas.y + found.body.position.y,
				}
			: null
	})
}

const followCount = (page: Page) =>
	page.evaluate(
		() =>
			(
				JSON.parse(
					localStorage.getItem('guest.followedArtists') ?? '[]',
				) as unknown[]
			).length,
	)

/** Tap bubbles until the guest follows `count` artists. */
async function followByTapping(page: Page, count: number): Promise<void> {
	await expect(async () => {
		if ((await followCount(page)) < count) {
			const at = await bubble(page)
			if (at) await page.mouse.click(at.x, at.y)
		}
		expect(await followCount(page)).toBeGreaterThanOrEqual(count)
	}).toPass({ timeout: 30_000, intervals: [1000] })
}

test(
	`@spec ${STORY} "From Welcome to a shared tier list"`,
	{
		tag: '@flow',
	},
	async ({ page }) => {
		await page.addInitScript(() => {
			localStorage.setItem('language', 'ja')
			localStorage.setItem('pwa.installed', 'true')
			// The help sheets that open on a first visit are not part of this story.
			for (const screen of ['discovery', 'timetable', 'my-artists']) {
				localStorage.setItem(`onboarding.helpSeen:${screen}`, '1')
			}
			navigator.canShare = () => true
			navigator.share = async (data) => {
				const file = data?.files?.[0]
				if (!file) return
				const reader = new FileReader()
				reader.onload = () => {
					Object.assign(window, {
						shared: { url: data?.url, name: file.name, image: reader.result },
					})
				}
				reader.readAsDataURL(file)
			}
		})
		await mockBackend(page)

		await page.goto('/welcome')
		await leaveOpening(page)
		await page.getByTestId('welcome-get-started').click()
		await expect(page).toHaveURL(/\/discovery/, { timeout: 30_000 })
		await followByTapping(page, 5)
		await flowShot(page, 'Discovery: the timetable is ready')

		// The finished progress is the way on: 「完成しました！」.
		await page.getByRole('link', { name: /完成しました/ }).click()
		await expect(page).toHaveURL(/\/timetable/)
		await page.getByRole('button', { name: /^東京/ }).first().click()
		const celebration = page.locator(
			'.celebration-overlay[data-state="active"]',
		)
		await expect(celebration).toBeVisible({ timeout: 15_000 })
		await flowShot(page, 'Timetable: the celebration')
		await celebration.click()

		await page.locator('.nav-tab[data-nav="my-artists"]').click()
		await expect(page.locator('.artist-row')).toHaveCount(5, {
			timeout: 15_000,
		})
		await flowShot(page, 'My Artists: the list view')

		await page.getByTestId('my-artists-swap').click()
		await expect(page.locator('tier-view .tier-artist')).toHaveCount(5)
		await expect(guideLine(page)).toHaveText(GUIDE, { timeout: 15_000 })
		await flowShot(page, 'My Artists: the Tier view')
		await page
			.locator('tier-view [data-tier-row="nearby"] .tier-artist')
			.first()
			.click()
		await page.getByTestId('tier-move-away').click()
		await expect(
			page.locator('tier-view [data-tier-row="away"] .tier-artist'),
		).toHaveCount(1)
		await flowShot(page, 'My Artists: one artist moved to AWAY')

		// The image is drawn before the tap, which opens the share sheet itself.
		await expect(page.getByTestId('tier-share')).toBeEnabled({
			timeout: 15_000,
		})
		await page.getByTestId('tier-share').click()

		type Shared = { url: string; name: string; image: string }
		const shared = () =>
			page.evaluate(() => (window as { shared?: Shared }).shared)
		await expect.poll(shared, { timeout: 15_000 }).toBeTruthy()
		const { url, name, image } = (await shared()) as Shared
		expect(url).toBe(
			`${new URL(page.url()).origin}/welcome?utm_source=share&utm_medium=fan&utm_campaign=tier`,
		)
		expect(name).toMatch(/\.png$/)
		const png = Buffer.from(image.split(',')[1], 'base64')
		// The PNG's own size, from its header.
		expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1080, 1350])
		await test.info().attach('The shared tier list', {
			body: png,
			contentType: 'image/png',
		})
		// Still a guest: nothing signed them in.
		expect(
			await page.evaluate(() =>
				Object.keys(localStorage).filter((k) => k.startsWith('oidc.user')),
			),
		).toEqual([])
	},
)

test(
	`@spec ${STORY} "The friend starts"`,
	{ tag: '@flow' },
	async ({ page }) => {
		await page.addInitScript(() => {
			localStorage.setItem('language', 'ja')
			localStorage.setItem('onboarding.helpSeen:discovery', '1')
		})
		await mockBackend(page)
		await enableAnalytics(page)
		const events = await recordPostHog(page)

		await page.goto(
			'/welcome?utm_source=share&utm_medium=fan&utm_campaign=tier',
		)
		await expect(page.getByTestId('welcome-share-note')).toHaveText(
			'あなただけの遠征 Tier 表を作ろう！',
			{ timeout: 30_000 },
		)
		await leaveOpening(page)
		await flowShot(page, 'Welcome: a friend from a shared tier list')
		await page.getByTestId('welcome-get-started').click()
		await expect(page).toHaveURL(/\/discovery/, { timeout: 30_000 })

		await expect
			.poll(
				() =>
					named(events, '$pageview')
						.filter((e) =>
							String(e.properties.$current_url).includes('/discovery'),
						)
						.map((e) => e.properties.utm_campaign),
				{ timeout: 30_000 },
			)
			.toContain('tier')
	},
)

// @spec stories/complete-onboarding "A friend on the tier list story reaches the Timetable by the bottom navigation"
test(
	`@spec ${STORY} "The friend makes a tier list first"`,
	{
		tag: '@flow',
	},
	async ({ page }) => {
		await page.addInitScript(() => {
			localStorage.setItem('language', 'ja')
			localStorage.setItem('pwa.installed', 'true')
			for (const screen of ['discovery', 'timetable', 'my-artists']) {
				localStorage.setItem(`onboarding.helpSeen:${screen}`, '1')
			}
			navigator.canShare = () => true
			navigator.share = async () => {
				;(window as { shareEnded?: boolean }).shareEnded = true
			}
		})
		await mockBackend(page)

		// The friend opens the shared address.
		await page.goto(
			'/welcome?utm_source=share&utm_medium=fan&utm_campaign=tier',
		)
		await leaveOpening(page)
		await page.getByTestId('welcome-get-started').click()
		await expect(page).toHaveURL(/\/discovery/, { timeout: 30_000 })
		await followByTapping(page, 5)
		await flowShot(page, 'Discovery: the friend followed five artists')

		await page.getByRole('link', { name: '次へ Tier 表を作る' }).click()
		await expect(page).toHaveURL(/\/my-artists\?view=tier$/)
		// No home area is asked here.
		await expect(guideLine(page)).toHaveText(GUIDE, { timeout: 15_000 })
		await expect(page.locator('.home-area-prompt-dialog')).toHaveCount(0)

		await page
			.locator('tier-view [data-tier-row="nearby"] .tier-artist')
			.first()
			.click()
		await page.getByTestId('tier-move-away').click()
		await expect(
			page.locator('tier-view [data-tier-row="away"] .tier-artist'),
		).toHaveCount(1)

		await expect(page.getByTestId('tier-share')).toBeEnabled({
			timeout: 15_000,
		})
		await page.getByTestId('tier-share').click()

		// The friend stays on the Tier view, as after closing the share.
		await expect
			.poll(() =>
				page.evaluate(() => (window as { shareEnded?: boolean }).shareEnded),
			)
			.toBe(true)
		await expect(page).toHaveURL(/\/my-artists\?view=tier$/)
		await expect(page.getByTestId('tier-share')).toBeEnabled()
		await flowShot(page, 'Tier view: after the friend shared the tier list')

		// The Timetable is one tap away, and is the screen that asks for the home area.
		await tapTab(page, 'timetable')
		await expect(page).toHaveURL(/\/timetable/)
		const prompt = page.locator('.home-area-prompt-dialog')
		await expect(prompt).toBeVisible()
		await flowShot(page, 'Timetable: the home area is asked')

		// The friend chooses a home, and onboarding is complete.
		await prompt.getByRole('button', { name: /^東京/ }).click()
		await expect(prompt).toBeHidden()
		await expect
			.poll(() =>
				page.evaluate(() => localStorage.getItem('onboardingComplete')),
			)
			.toBe('true')
	},
)

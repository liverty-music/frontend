import { concertWire } from '../support/concert-wire'
import { fakeId } from '../support/fake-id'
import { flowShot } from '../support/flow-shot'
import { enableAnalytics, named, recordPostHog } from '../support/posthog'
import { expect, type Page, test } from '../support/test'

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

test(`@spec ${STORY} "From Welcome to a shared tier list"`, {
	tag: '@flow',
}, async ({ page }) => {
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
	await page.getByTestId('welcome-get-started').click()
	await expect(page).toHaveURL(/\/discovery/, { timeout: 30_000 })
	await followByTapping(page, 5)
	await flowShot(page, 'Discovery: the timetable is ready')

	// The finished progress is the way on: 「完成しました！」.
	await page.getByRole('link', { name: /完成しました/ }).click()
	await expect(page).toHaveURL(/\/timetable/)
	await page.getByRole('button', { name: /^東京/ }).first().click()
	const celebration = page.locator('.celebration-overlay[data-state="active"]')
	await expect(celebration).toBeVisible({ timeout: 15_000 })
	await flowShot(page, 'Timetable: the celebration')
	await celebration.click()

	await page.locator('.nav-tab[data-nav="my-artists"]').click()
	await expect(page.locator('.artist-row')).toHaveCount(5, { timeout: 15_000 })
	await flowShot(page, 'My Artists: the list view')

	// Share on the list view shows the Tier view, where the image is made.
	await page.getByTestId('tier-share').click()
	await expect(page.locator('tier-view .tier-artist')).toHaveCount(5)
	await expect(page.locator('guide-line .guide-line')).toContainText(
		'いちばんの推しを AWAY へ！',
		{ timeout: 15_000 },
	)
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

	await page.getByTestId('tier-share').click()
	await expect(page.getByTestId('share-preview')).toHaveAttribute(
		'data-state',
		'ready',
		{ timeout: 15_000 },
	)
	await flowShot(page, 'Share preview: the tier list')
	await page.getByTestId('share-preview-share').click()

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
})

test(`@spec ${STORY} "The friend starts"`, { tag: '@flow' }, async ({
	page,
}) => {
	await page.addInitScript(() => {
		localStorage.setItem('language', 'ja')
		localStorage.setItem('onboarding.helpSeen:discovery', '1')
	})
	await mockBackend(page)
	await enableAnalytics(page)
	const events = await recordPostHog(page)

	await page.goto('/welcome?utm_source=share&utm_medium=fan&utm_campaign=tier')
	await expect(page.getByTestId('welcome-share-note')).toHaveText(
		'あなたも推しの遠征 Tier 表を作ろう',
		{ timeout: 30_000 },
	)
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
})

test(`@spec ${STORY} "The friend makes a tier list first"`, {
	tag: '@flow',
}, async ({ page }) => {
	await page.addInitScript(() => {
		localStorage.setItem('language', 'ja')
		localStorage.setItem('pwa.installed', 'true')
		for (const screen of ['discovery', 'timetable', 'my-artists']) {
			localStorage.setItem(`onboarding.helpSeen:${screen}`, '1')
		}
		navigator.canShare = () => true
		navigator.share = async () => {}
	})
	await mockBackend(page)

	// The friend opens the shared address.
	await page.goto('/welcome?utm_source=share&utm_medium=fan&utm_campaign=tier')
	await page.getByTestId('welcome-get-started').click()
	await expect(page).toHaveURL(/\/discovery/, { timeout: 30_000 })
	await followByTapping(page, 5)
	await flowShot(page, 'Discovery: the friend followed five artists')

	await page.getByRole('link', { name: '次へ Tier 表を作る' }).click()
	await expect(page).toHaveURL(/\/my-artists\?view=tier$/)
	// The home-area prompt lights the HOME row.
	await expect(page.locator('[data-tier-row="home"]')).toHaveAttribute(
		'data-home-spot',
		'row',
	)
	await flowShot(page, 'My Artists: the home area is asked on the HOME row')
	await page.getByRole('button', { name: /^東京/ }).first().click()
	await expect(page.locator('guide-line .guide-line')).toContainText(
		'いちばんの推しを AWAY へ！',
		{ timeout: 15_000 },
	)

	await page
		.locator('tier-view [data-tier-row="nearby"] .tier-artist')
		.first()
		.click()
	await page.getByTestId('tier-move-away').click()
	await expect(
		page.locator('tier-view [data-tier-row="away"] .tier-artist'),
	).toHaveCount(1)

	await page.getByTestId('tier-share').click()
	await expect(page.getByTestId('share-preview')).toHaveAttribute(
		'data-state',
		'ready',
		{ timeout: 15_000 },
	)
	await page.getByTestId('share-preview-share').click()

	await expect(page).toHaveURL(/\/timetable/)
	// The preview did not stay over the next screen.
	await expect(page.getByTestId('share-preview')).toBeHidden()
	await flowShot(page, 'Timetable: after the friend shared the tier list')
})

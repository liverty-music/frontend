import { concertWire } from '../support/concert-wire'
import { fakeId } from '../support/fake-id'
import {
	callsOf,
	FAN_EMAIL,
	FAN_SUB,
	mockFanRpc,
	mockIdentityProvider,
	seedSignedIn,
} from '../support/fan-auth'
import { flowShot } from '../support/flow-shot'
import { expect, type Page, test } from '../support/test'

/**
 * The home-area prompt: who is asked, what stays clear around the question, and
 * how it closes. A guest's follows are kept on the device and the backend is
 * mocked.
 */

test.describe.configure({ timeout: 90_000 })
test.use({ viewport: { width: 375, height: 812 }, locale: 'ja-JP' })

const SELECTOR = 'components/infrastructure/fan/web/global/home-area-selector'

const ARTISTS = [
	'YOASOBI',
	'Vaundy',
	'King Gnu',
	'Mrs. GREEN APPLE',
	'back number',
].map((name, i) => ({ id: fakeId(`home-prompt-${i}`), name, mbid: '' }))

/** One concert in Tokyo for each artist, a month from now. */
function concerts() {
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
				home: ARTISTS.map((a) => ({
					id: { value: fakeId(`concert-${a.id}`) },
					performers: [{ id: { value: a.id }, name: { value: a.name } }],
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

async function seed(
	page: Page,
	options: { onboardingComplete?: boolean; follows?: number } = {},
): Promise<void> {
	const { onboardingComplete = false, follows = ARTISTS.length } = options
	await page.addInitScript(
		({ entries, onboardingComplete }) => {
			if (sessionStorage.getItem('__seeded')) return
			sessionStorage.setItem('__seeded', '1')
			localStorage.setItem('language', 'ja')
			localStorage.setItem('pwa.installed', 'true')
			localStorage.setItem('onboardingComplete', String(onboardingComplete))
			for (const screen of ['discovery', 'timetable', 'my-artists']) {
				localStorage.setItem(`onboarding.helpSeen:${screen}`, '1')
			}
			localStorage.setItem('guest.followedArtists', JSON.stringify(entries))
		},
		{
			entries: ARTISTS.slice(0, follows).map((artist) => ({
				artist,
				hype: 'nearby',
			})),
			onboardingComplete,
		},
	)
	await page.route('**/liverty_music.rpc.**', (route) =>
		route.fulfill({
			status: 200,
			contentType: 'application/json',
			body: JSON.stringify(
				route.request().url().includes('ConcertService/ListByArtists')
					? concerts()
					: {},
			),
		}),
	)
}

const prompt = (page: Page) => page.locator('.home-area-prompt-dialog')

/** Whether no part of the line or the selector lies over the spot. */
const clearOfSpot = (page: Page) =>
	page.evaluate(() => {
		const spot = document
			.querySelector('[data-home-spot]')
			?.getBoundingClientRect()
		const panel = document
			.querySelector('.home-area-prompt-panel')
			?.getBoundingClientRect()
		if (!spot || !panel) return false
		return (
			panel.right <= spot.left ||
			panel.left >= spot.right ||
			panel.bottom <= spot.top ||
			panel.top >= spot.bottom
		)
	})

test(`@spec ${SELECTOR} "A guest reaches the Timetable without a home"`, {
	tag: '@flow',
}, async ({ page }) => {
	await seed(page)
	await page.goto('/timetable')

	const dialog = page.getByRole('dialog', {
		name: 'あなたの地元のライブは、ここに並ぶよ。地元はどこ？',
	})
	await expect(dialog).toBeVisible({ timeout: 30_000 })
	// The clear column runs from the HOME head down, over the HOME lane.
	const spot = await page.locator('[data-home-spot="column"]').boundingBox()
	const head = await page.locator('[data-stage="home"]').boundingBox()
	expect(spot?.y).toBeCloseTo(head?.y ?? -1, 0)
	expect(spot?.width).toBeCloseTo(head?.width ?? -1, 0)
	expect(spot?.height).toBeGreaterThan(400)
	await flowShot(page, 'Timetable: the home-area prompt beside the HOME column')

	// The dimmed area and ESC leave it open, even pressed again.
	await page.mouse.click(20, 500)
	await page.keyboard.press('Escape')
	await page.keyboard.press('Escape')
	await expect(dialog).toBeVisible()
	await expect(dialog.getByRole('button', { name: 'あとで' })).toHaveCount(0)

	await dialog.getByRole('button', { name: /^東京/ }).click()
	await expect(prompt(page)).toBeHidden()
	expect(await page.evaluate(() => localStorage.getItem('guest.home'))).toBe(
		'JP-13',
	)
	await expect(page.locator('[data-lane="home"] concert-card')).toHaveCount(5)
	// The cards are dealt into their columns.
	expect(
		await page.evaluate(() =>
			document
				.getAnimations()
				.some(
					(a) =>
						(a as CSSAnimation).animationName === 'deal-in' &&
						(a.effect as KeyframeEffect).target?.localName === 'concert-card',
				),
		),
	).toBe(true)
	// The celebration opens once the prompt is off the screen.
	await expect(
		page.locator('.celebration-overlay[data-state="active"]'),
	).toBeVisible({ timeout: 15_000 })
})

for (const width of [320, 375]) {
	test(`@spec ${SELECTOR} "The prompt does not hide what it explains" (${width} px)`, async ({
		page,
	}) => {
		await page.setViewportSize({ width, height: 700 })
		await seed(page)
		await page.goto('/timetable')
		await expect(prompt(page)).toBeVisible({ timeout: 30_000 })

		await expect.poll(() => clearOfSpot(page)).toBe(true)
		// Every area is inside the panel, none cut off at its side.
		expect(
			await page.evaluate(() => {
				const panel = document.querySelector('.home-area-prompt-panel')
				const box = panel?.getBoundingClientRect()
				if (!panel || !box) return ['no panel']
				return [...panel.querySelectorAll<HTMLElement>('.selector-option')]
					.filter((chip) => {
						const c = chip.getBoundingClientRect()
						return (
							c.left < box.left ||
							c.right > box.right ||
							chip.scrollWidth > chip.clientWidth
						)
					})
					.map((chip) => chip.textContent?.trim())
			}),
		).toEqual([])
		await flowShot(page, `Timetable: the home-area prompt at ${width} px`)
	})
}

for (const [width, height] of [
	[390, 844],
	[360, 700],
] as const) {
	test(`@spec ${SELECTOR} "The prompt does not hide what it explains" (Tier view ${width}x${height})`, async ({
		page,
	}) => {
		await page.setViewportSize({ width, height })
		await seed(page)
		await page.goto('/my-artists?view=tier')
		await expect(prompt(page)).toBeVisible({ timeout: 30_000 })

		await expect.poll(() => clearOfSpot(page)).toBe(true)
		// The question stays on the screen; what does not fit scrolls inside it.
		const panel = await page.locator('.home-area-prompt-panel').boundingBox()
		expect(panel?.y).toBeGreaterThanOrEqual(0)
		// The first area has the focus, not the panel that scrolls around it.
		await expect(
			prompt(page).getByRole('button', { name: /^東京/ }),
		).toBeFocused()
		await flowShot(
			page,
			`Tier view: the home-area prompt at ${width}x${height}`,
		)
	})
}

test(`@spec ${SELECTOR} "Guest after onboarding closes the sheet"`, async ({
	page,
}) => {
	await seed(page, { onboardingComplete: true })
	await page.goto('/my-artists')
	await expect(prompt(page)).toBeVisible({ timeout: 30_000 })
	await expect(prompt(page)).toContainText(
		'Home にすると、地元のライブを通知するよ。地元はどこ？',
	)
	await expect.poll(() => clearOfSpot(page)).toBe(true)
	await flowShot(page, 'My Artists: the home-area prompt under the Home dot')

	// Left on a region's prefectures: the next prompt starts over.
	await prompt(page).getByRole('button', { name: '関東' }).click()
	await prompt(page).getByRole('button', { name: 'あとで' }).click()
	await expect(prompt(page)).toBeHidden()
	await expect(page).toHaveURL(/\/my-artists/)
	expect(
		await page.evaluate(() => localStorage.getItem('guest.home')),
	).toBeNull()

	await page.locator('.nav-tab[data-nav="timetable"]').click()
	await expect(prompt(page)).toBeVisible()
	// The first step again: 関東's prefectures, whose 東京 reads the same, are gone.
	await expect(prompt(page).getByRole('button', { name: '関東' })).toBeVisible()
	await expect(
		prompt(page).getByRole('button', { name: '東京', exact: true }),
	).toBeFocused()
})

test(`@spec ${SELECTOR} "My Artists with no follows"`, async ({ page }) => {
	await seed(page, { follows: 0 })
	await page.goto('/my-artists')

	await expect(page.getByTestId('discover-link')).toBeVisible({
		timeout: 30_000,
	})
	await expect(prompt(page)).toBeHidden()
})

test(`@spec ${SELECTOR} "Signed-in fan without a home opens My Artists"`, async ({
	page,
}) => {
	let home: Record<string, unknown> | undefined
	const user = () => ({
		id: { value: '00000000-0000-4000-8000-c00000000009' },
		email: { value: FAN_EMAIL },
		preferredLanguage: 'ja',
		...(home ? { home } : {}),
	})
	await page.addInitScript(seedSignedIn, { sub: FAN_SUB, email: FAN_EMAIL })
	await page.addInitScript(() => {
		localStorage.setItem('language', 'ja')
		localStorage.setItem('onboardingComplete', 'true')
		localStorage.setItem('onboarding.helpSeen:my-artists', '1')
	})
	await mockIdentityProvider(page)
	const calls = await mockFanRpc(page, {
		'UserService/Get': () => ({ body: { user: user() } }),
		'UserService/SetHome': (body) => {
			home = body.home as Record<string, unknown>
			return { body: { user: user() } }
		},
		'FollowService/List': {
			artists: ARTISTS.slice(0, 2).map((a) => ({
				artist: { id: { value: a.id }, name: { value: a.name } },
				hype: 'HYPE_TYPE_NEARBY',
			})),
		},
	})
	await page.goto('/my-artists')

	await expect(prompt(page)).toBeVisible({ timeout: 30_000 })
	// A signed-in fan is not offered to leave it for later.
	await expect(
		prompt(page).getByRole('button', { name: 'あとで' }),
	).toHaveCount(0)
	await prompt(page).getByRole('button', { name: /^東京/ }).click()
	await expect(prompt(page)).toBeHidden()
	expect(callsOf(calls, 'UserService/SetHome').at(-1)?.body.home).toMatchObject(
		{
			countryCode: 'JP',
			level1: 'JP-13',
		},
	)
})

test(`@spec ${SELECTOR} "Concert page does not ask"`, async ({ page }) => {
	const EVENT_ID = fakeId('home-prompt-event')
	const day = new Date()
	day.setDate(day.getDate() + 30)
	const concert = {
		id: { value: EVENT_ID },
		performers: [{ id: { value: ARTISTS[0].id }, name: { value: 'YOASOBI' } }],
		series: {
			id: { value: fakeId('home-prompt-series') },
			title: { value: 'Home Tour' },
			publishState: 'PUBLISH_STATE_PUBLISHED',
		},
		localDate: {
			value: {
				year: day.getFullYear(),
				month: day.getMonth() + 1,
				day: day.getDate(),
			},
		},
		venue: { name: { value: 'Zepp' }, adminArea: { value: 'JP-13' } },
	}
	await page.addInitScript(seedSignedIn, { sub: FAN_SUB, email: FAN_EMAIL })
	await page.addInitScript(() => {
		localStorage.setItem('language', 'ja')
		localStorage.setItem('onboardingComplete', 'true')
		for (const screen of ['discovery', 'timetable', 'my-artists']) {
			localStorage.setItem(`onboarding.helpSeen:${screen}`, '1')
		}
	})
	await mockIdentityProvider(page)
	// The account has no home.
	const calls = await mockFanRpc(page, {
		'UserService/Get': {
			user: {
				id: { value: '00000000-0000-4000-8000-c00000000010' },
				email: { value: FAN_EMAIL },
				preferredLanguage: 'ja',
			},
		},
		'ConcertService/Get': concertWire({ concert }),
		'ConcertService/ListBySeries': concertWire({ concerts: [concert] }),
	})

	await page.goto(`/concerts/${EVENT_ID}`)
	await expect(page.getByText('Home Tour').first()).toBeVisible({
		timeout: 30_000,
	})
	await expect
		.poll(() => callsOf(calls, 'UserService/Get').length)
		.toBeGreaterThan(0)
	await expect(prompt(page)).toBeHidden()

	await page.goto('/discovery')
	await expect(page.locator('artist-bubbles')).toBeVisible({ timeout: 30_000 })
	await expect(prompt(page)).toBeHidden()

	await page.goto('/settings')
	await expect(page.getByTestId('settings-scroll')).toBeVisible()
	await expect(prompt(page)).toBeHidden()

	// The same account is asked where the home matters.
	await page.goto('/timetable')
	await expect(prompt(page)).toBeVisible()
})

test('A prompt that cannot be loaded does not hold the screen', async ({
	page,
}) => {
	await seed(page)
	// The chunk of the prompt cannot be fetched (offline, or replaced by a deploy).
	await page.route('**/home-area-prompt/**', (route) => route.abort())
	await page.route('**/home-area-prompt-*.js', (route) => route.abort())
	await page.goto('/timetable')

	// The Timetable goes on without asking: its lanes show, and no dialog or
	// blocked state is left behind.
	await expect(page.locator('[data-stage="home"]')).toBeVisible({
		timeout: 30_000,
	})
	await expect(prompt(page)).toHaveCount(0)
	// The empty-state text is withheld only while the prompt is asking.
	await expect(
		page.locator('timetable-route [data-testid="discover-link"]').first(),
	).toBeVisible({ timeout: 30_000 })
})

test('A screen opened while the prompt failed to load is still asked', async ({
	page,
}) => {
	await seed(page)
	// The first fetch of the prompt's chunk fails, after the fan has moved on.
	let fail = (): void => {}
	const movedOn = new Promise<void>((resolve) => {
		fail = resolve
	})
	let asked = false
	for (const chunk of ['**/home-area-prompt.ts*', '**/home-area-prompt-*.js']) {
		await page.route(chunk, async (route) => {
			if (asked) return route.continue()
			asked = true
			await movedOn
			return route.abort()
		})
	}
	await page.goto('/timetable')
	await expect.poll(() => asked, { timeout: 30_000 }).toBe(true)
	await page.locator('.nav-tab[data-nav="my-artists"]').click()
	await expect(page.locator('.artist-row').first()).toBeVisible()
	fail()

	await expect(prompt(page)).toBeVisible({ timeout: 15_000 })
})

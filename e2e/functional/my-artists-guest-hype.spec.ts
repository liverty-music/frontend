import { fakeId } from '../support/fake-id'
import { expect, type Page, test } from '../support/test'

// The first page load compiles the app on the dev server; allow for it.
test.describe.configure({ timeout: 60_000 })

/**
 * A guest's hype change on My Artists: kept in the artist's entry of
 * `guest.followedArtists`, never reverted, and decoupled from onboarding.
 */

const CAPABILITY = 'components/infrastructure/fan/web/route/my-artists'

const A = { id: fakeId('hype-artist-a'), name: 'Artist A', mbid: '' }
const B = { id: fakeId('hype-artist-b'), name: 'Artist B', mbid: '' }

type Hype = 'watch' | 'home' | 'nearby' | 'away'

async function open(page: Page, onboardingComplete: 'true' | 'false') {
	await page.addInitScript(
		({ entries, onboardingComplete }) => {
			if (sessionStorage.getItem('__seeded')) return
			sessionStorage.setItem('__seeded', '1')
			localStorage.setItem('onboardingComplete', onboardingComplete)
			localStorage.setItem('onboarding.celebrationShown', '1')
			localStorage.setItem('onboarding.helpSeen:my-artists', '1')
			localStorage.setItem('guest.home', 'JP-13')
			localStorage.setItem('language', 'ja')
			localStorage.setItem('guest.followedArtists', JSON.stringify(entries))
		},
		{
			entries: [
				{ artist: A, hype: 'nearby' },
				{ artist: B, hype: 'nearby' },
			],
			onboardingComplete,
		},
	)
	await page.route('**/liverty_music.rpc.**', (route) =>
		route.fulfill({ status: 200, contentType: 'application/json', body: '{}' }),
	)
	await page.goto('/my-artists')
	await expect(page.locator('[data-artist-rows] .artist-row')).toHaveCount(2, {
		timeout: 20_000,
	})
}

/** Pick a hype level on the n-th artist row. */
async function setHype(page: Page, row: number, hype: Hype) {
	await page.evaluate(
		({ row, hype }) => {
			const tr = document.querySelectorAll('[data-artist-rows] .artist-row')[
				row
			]
			const dots = [...tr.querySelectorAll<HTMLElement>('.hype-dot')]
			const index = dots.findIndex((d) => d.dataset.level === hype)
			tr.querySelectorAll<HTMLInputElement>('input[type="radio"]')[
				index
			].dispatchEvent(new Event('change', { bubbles: true }))
		},
		{ row, hype },
	)
}

const stored = async (page: Page): Promise<Record<string, Hype>> => {
	const raw = await page.evaluate(() =>
		localStorage.getItem('guest.followedArtists'),
	)
	const entries = JSON.parse(raw ?? '[]') as {
		artist: { id: string }
		hype: Hype
	}[]
	return Object.fromEntries(entries.map((e) => [e.artist.id, e.hype]))
}

const activeLevel = (page: Page, row: number) =>
	page
		.locator('[data-artist-rows] .artist-row')
		.nth(row)
		.locator('.hype-dot[data-active="true"]')

const onboardingFlag = (page: Page) =>
	page.evaluate(() => localStorage.getItem('onboardingComplete'))

test('@spec stories/set-hype-for-an-artist "Guest changes a hype level" @spec components/infrastructure/fan/web/global/prompt-card "A guest changes a hype level on My Artists"', async ({
	page,
}) => {
	await open(page, 'true')
	const rows = page.locator('[data-artist-rows] .artist-row')
	const card = page.locator('.prompt-card[data-kind="sign_up"]')
	await expect(card).toBeVisible()
	// Every request to the server from here on.
	const requests: string[] = []
	page.on('request', (request) => {
		if (request.url().includes('liverty_music.rpc.'))
			requests.push(request.url())
	})

	await rows.nth(0).locator('.hype-label').nth(3).click()

	await expect(activeLevel(page, 0)).toHaveAttribute('data-level', 'away')
	await expect.poll(async () => (await stored(page))[A.id]).toBe('away')
	await expect(card).toBeVisible()
	// The card is the one prompt to sign up: no snack offers it as well.
	await expect(page.locator('.snack-item')).toHaveCount(0)
	await expect(page.getByRole('button', { name: 'Sign Up' })).toHaveCount(1)
	const box = await card.boundingBox()
	const header = await page.locator('[data-hype-header]').boundingBox()
	if (!box || !header) throw new Error('no card or header')
	expect(box.y + box.height).toBeLessThanOrEqual(header.y)
	// A save would be sent at once, so a short window is enough.
	// eslint-disable-next-line playwright/no-wait-for-timeout -- an absence check; a request that is not made has no event to wait for
	await page.waitForTimeout(500)
	expect(requests).toEqual([])
})

test(`@spec ${CAPABILITY} "A guest changes a level during onboarding"`, async ({
	page,
}) => {
	await open(page, 'false')
	await expect(page.locator('.prompt-card[data-kind="sign_up"]')).toBeVisible()

	await setHype(page, 0, 'away')

	await expect
		.poll(() => stored(page))
		.toEqual({ [A.id]: 'away', [B.id]: 'nearby' })
	await expect(activeLevel(page, 0)).toHaveAttribute('data-level', 'away')
	// Onboarding is untouched: no step advance, no completion.
	expect(await onboardingFlag(page)).toBe('false')
	await expect(page).toHaveURL(/\/my-artists$/)
	await expect(page.locator('.prompt-card[data-kind="sign_up"]')).toBeVisible()
})

test(`@spec ${CAPABILITY} "A guest changes a level after onboarding"`, async ({
	page,
}) => {
	await open(page, 'true')

	await setHype(page, 1, 'home')

	await expect
		.poll(() => stored(page))
		.toEqual({ [A.id]: 'nearby', [B.id]: 'home' })
	await expect(activeLevel(page, 1)).toHaveAttribute('data-level', 'home')
	// No modal dialog; the sign-up card stays.
	await expect(page.locator('dialog[open]')).toHaveCount(0)
	await expect(page.locator('.prompt-card[data-kind="sign_up"]')).toBeVisible()
	// The level is kept on the device: a reload shows it again.
	await page.reload()
	await expect(activeLevel(page, 1)).toHaveAttribute('data-level', 'home')
})

// @spec components/infrastructure/fan/web/route/my-artists "Reduced motion stops the pulse"
test('under reduced motion the marked dot keeps its glow and does not pulse', async ({
	page,
}) => {
	await open(page, 'true')
	const dot = activeLevel(page, 0)
	const style = () =>
		dot.evaluate((el) => {
			const { animationName, boxShadow } = getComputedStyle(el)
			return { animationName, glows: boxShadow !== 'none' }
		})
	await expect.poll(style).toEqual({ animationName: 'dot-pulse', glows: true })

	await page.emulateMedia({ reducedMotion: 'reduce' })

	await expect.poll(style).toEqual({ animationName: 'none', glows: true })
})

test(`@spec ${CAPABILITY} "Raising brings back a closed prompt card"`, async ({
	page,
}) => {
	await open(page, 'true')
	const card = page.locator('.prompt-card[data-kind="sign_up"]')
	await card.getByRole('button', { name: '閉じる' }).click()
	await expect(card).toHaveCount(0)
	// Hold the burst where it starts, so its place can be read at leisure.
	await page.addStyleTag({
		content: '.hype-burst { animation-play-state: paused !important; }',
	})

	const away = page
		.locator('[data-artist-rows] .artist-row')
		.nth(0)
		.locator('.hype-label')
		.nth(3)
	const before = await away.boundingBox()
	await away.click()

	// The card is back above the list, and the row has moved down for it.
	await expect(card).toBeVisible()
	await expect(away.locator('.hype-burst')).toHaveCount(1)
	const middle = (box: {
		x: number
		y: number
		width: number
		height: number
	}) => [box.x + box.width / 2, box.y + box.height / 2].map(Math.round)
	await expect(async () => {
		const [dot, burst] = [
			await away.boundingBox(),
			await away.locator('.hype-burst').boundingBox(),
		]
		if (!before || !dot || !burst) throw new Error('no box')
		expect(dot.y).toBeGreaterThan(before.y)
		expect(middle(burst)).toEqual(middle(dot))
	}).toPass()
})

import { fakeId } from '../support/fake-id'
import {
	box,
	enterEditMode,
	intersects,
	publishSnack,
	settle,
} from '../support/fan-shell'
import { flowShot } from '../support/flow-shot'
import { expect, type Locator, type Page, test } from '../support/test'

/**
 * My Artists' Tier view in the real app: the swap tile, the address, moving an
 * artist by tapping and by dragging, and what stays on the device. A guest's
 * follows are kept on the device and the backend is mocked.
 */

test.describe.configure({ timeout: 90_000 })
test.use({ viewport: { width: 375, height: 812 }, locale: 'ja-JP' })

const CAPABILITY = 'components/infrastructure/fan/web/route/my-artists'
const SNACK_BAR = 'components/infrastructure/fan/web/global/snack-bar'

const ARTISTS = ['YOASOBI', 'Vaundy', 'King Gnu'].map((name, i) => ({
	id: fakeId(`tier-view-${i}`),
	name,
	mbid: '',
}))

async function open(
	page: Page,
	address = '/my-artists',
	// Levels the fan chose: the Tier view's guide moment is over.
	{ chosen = false, artists = ARTISTS } = {},
): Promise<void> {
	await page.addInitScript(
		({ artists, chosen }) => {
			if (sessionStorage.getItem('__seeded')) return
			sessionStorage.setItem('__seeded', '1')
			localStorage.setItem('language', 'ja')
			localStorage.setItem('pwa.installed', 'true')
			localStorage.setItem('onboardingComplete', 'true')
			localStorage.setItem('onboarding.celebrationShown', '1')
			localStorage.setItem('onboarding.helpSeen:my-artists', '1')
			localStorage.setItem('guest.home', 'JP-13')
			localStorage.setItem(
				'guest.followedArtists',
				JSON.stringify(
					artists.map((artist) => ({
						artist,
						hype: 'nearby',
						...(chosen && { hypeSetBy: 'fan' }),
					})),
				),
			)
		},
		{ artists, chosen },
	)
	await page.route('**/liverty_music.rpc.**', (route) =>
		route.fulfill({ status: 200, contentType: 'application/json', body: '{}' }),
	)
	await page.goto(address)
}

/** `count` artists, each with a name of 2 to 12 characters. */
const crowd = (count: number) =>
	Array.from({ length: count }, (_, i) => ({
		id: fakeId(`tier-crowd-${i}`),
		name: `${'Ab'.repeat(1 + (i % 6))}${i}`.slice(0, 12),
		mbid: '',
	}))

const inRow = (page: Page, row: string) =>
	page.locator(`tier-view [data-tier-row="${row}"] .tier-artist-name`)

test(
	`@spec ${CAPABILITY} "Switching views"`,
	{ tag: '@flow' },
	async ({ page }) => {
		await open(page)
		await expect(page.locator('.artist-row')).toHaveCount(3, {
			timeout: 30_000,
		})
		const length = await page.evaluate(() => history.length)

		await page.getByTestId('my-artists-swap').click()

		await expect(page).toHaveURL(/\/my-artists\?view=tier$/)
		await expect(inRow(page, 'nearby')).toHaveText([
			'YOASOBI',
			'Vaundy',
			'King Gnu',
		])
		expect(await page.evaluate(() => history.length)).toBe(length)
		await flowShot(page, 'My Artists: the Tier view')
	},
)

test(`@spec ${CAPABILITY} "Sharing without moving"`, async ({ page }) => {
	await page.addInitScript(() => {
		navigator.canShare = () => true
		navigator.share = async (data) => {
			;(window as { shared?: { files: number } }).shared = {
				files: data?.files?.length ?? 0,
			}
		}
	})
	await open(page, '/my-artists?view=tier')
	// The moment lights the AWAY and NEARBY rows, in edit mode.
	await expect(page.locator('.tier-guide-area[data-guide-active]')).toBeVisible(
		{ timeout: 30_000 },
	)
	await expect(page.locator('.edit-action-bar')).toBeVisible()
	await expect(page.getByTestId('tier-share')).toHaveCount(0)

	// Done ends the moment and edit mode together, and Share is shown.
	await page.locator('.edit-action-bar').getByRole('button').click()
	await expect(page.locator('[data-guide-active]')).toHaveCount(0)
	await expect(page.locator('.edit-action-bar')).toHaveCount(0)
	await expect(page.getByTestId('tier-share')).toBeEnabled({ timeout: 15_000 })
	await page.getByTestId('tier-share').click()

	// The share sheet got the share sheet got the image of all three under NEARBY.
	await expect(page.locator('[data-guide-active]')).toHaveCount(0)
	await expect
		.poll(() =>
			page.evaluate(() => (window as { shared?: { files: number } }).shared),
		)
		.toEqual({ files: 1 })
	await expect(inRow(page, 'nearby')).toHaveText([
		'YOASOBI',
		'Vaundy',
		'King Gnu',
	])
})

test(`@spec ${SNACK_BAR} "My Artists' swap tile stays in place"`, async ({
	page,
}) => {
	await open(page)
	await expect(page.locator('.artist-row')).toHaveCount(3, { timeout: 30_000 })
	const tile = page.getByTestId('my-artists-swap')
	await expect(tile).toBeVisible()
	await settle(page, 'my-artists-route')
	const before = await box(tile)

	await publishSnack(page, 'Saved', 60_000)
	const snack = page.locator('.snack-item:popover-open')
	await expect(snack).toBeVisible()
	await settle(page, 'snack-bar')

	// One space-3xs step above the tile, and the tile has not moved.
	const after = await box(tile)
	const s = await box(snack)
	const step = await page.evaluate(() => {
		const probe = document.createElement('div')
		probe.style.blockSize = 'var(--space-3xs)'
		document.body.append(probe)
		const px = probe.getBoundingClientRect().height
		probe.remove()
		return px
	})
	expect(step).toBeGreaterThan(0)
	expect(after.x).toBeCloseTo(before.x, 0)
	expect(after.y).toBeCloseTo(before.y, 0)
	expect(after.y - (s.y + s.height)).toBeCloseTo(step, 0)
	expect(intersects(after, s)).toBe(false)

	// Still tappable under the open snack bar.
	await tile.click()
	await expect(page).toHaveURL(/\/my-artists\?view=tier$/)
})

test(`@spec ${CAPABILITY} "Move to AWAY by tapping"`, async ({ page }) => {
	await open(page, '/my-artists?view=tier', { chosen: true })
	await expect(inRow(page, 'nearby')).toHaveCount(3, { timeout: 30_000 })

	// @spec components/infrastructure/fan/web/route/my-artists "Tapping a card outside edit mode"
	await page.getByRole('button', { name: 'Vaundy' }).click()
	await expect(page.getByRole('button', { name: 'Vaundy' })).toHaveAttribute(
		'aria-pressed',
		'false',
	)
	await expect(page.getByTestId('tier-move-away')).toHaveCount(0)

	// @spec components/infrastructure/fan/web/route/my-artists "Entering edit mode on the Tier view"
	// @spec components/infrastructure/fan/web/route/my-artists "Edit from the Tier view"
	await enterEditMode(page)
	await expect(page).toHaveURL(/\/my-artists\?view=tier$/)
	await expect(page.locator('tier-view[data-editing]')).toHaveCount(1)
	await expect(page.getByTestId('tier-share')).toHaveCount(0)
	await expect(page.getByTestId('my-artists-swap')).toHaveCount(0)

	await page.getByRole('button', { name: 'Vaundy' }).click()
	// @spec components/infrastructure/fan/web/route/my-artists "Selecting by tap shows the drop targets"
	await expect(page.locator('tier-view[data-moving]')).toHaveCount(1)
	await expect(page.getByTestId('tier-selected')).toHaveAttribute(
		'aria-pressed',
		'true',
	)
	await page.getByTestId('tier-move-away').click()

	await expect(inRow(page, 'away')).toHaveText(['Vaundy'])
	await expect(page.locator('tier-view[data-moving]')).toHaveCount(0)
	await expect(page.locator('.snack-item')).toHaveCount(0)
	const stored = await page.evaluate(() =>
		JSON.parse(localStorage.getItem('guest.followedArtists') ?? '[]'),
	)
	expect(stored[1]).toMatchObject({ hype: 'away', hypeSetBy: 'fan' })
})

test(`@spec ${CAPABILITY} "Keep an artist off the image"`, async ({ page }) => {
	await open(page, '/my-artists?view=tier', { chosen: true })
	await expect(inRow(page, 'nearby')).toHaveCount(3, { timeout: 30_000 })

	// Dragged with a mouse onto the last row, which becomes a drop target.
	await enterEditMode(page)
	const chip = page.getByRole('button', { name: 'King Gnu' })
	const from = await chip.boundingBox()
	if (!from) throw new Error('not on screen')
	await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
	await page.mouse.down()
	await page.mouse.move(from.x + from.width / 2 + 12, from.y - 12)
	await expect(page.locator('tier-view[data-moving]')).toHaveCount(1)
	await expect
		.poll(() => page.evaluate(() => document.getAnimations().length))
		.toBe(0)
	const to = await page
		.locator('tier-view [data-tier-row="excluded"] .tier-band')
		.boundingBox()
	if (!to) throw new Error('no drop target')
	await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, {
		steps: 8,
	})
	await page.mouse.up()

	await expect(inRow(page, 'excluded')).toHaveText(['King Gnu'])
	await expect(page.locator('[data-tier-row="excluded"]')).toContainText(
		'Nearby',
	)
	// Kept on the device: it is still there after a reload.
	await page.reload()
	await expect(inRow(page, 'excluded')).toHaveText(['King Gnu'], {
		timeout: 30_000,
	})
})

const CARD = 'components/infrastructure/fan/web/global/prompt-card'

/** The card sits in the list: inside the screen, above the first artist. */
async function expectCardAboveRows(page: Page): Promise<void> {
	await expect(async () => {
		const card = await page.locator('.prompt-card').boundingBox()
		const row = await page.locator('.artist-row').first().boundingBox()
		if (!card || !row) throw new Error('no card or no row')
		expect(card.x).toBeGreaterThanOrEqual(0)
		expect(card.x + card.width).toBeLessThanOrEqual(375)
		expect(card.width).toBeGreaterThan(row.width / 2)
		expect(card.y + card.height).toBeLessThanOrEqual(row.y)
	}).toPass()
}

test(`@spec ${CARD} "The card stays in its own list"`, async ({ page }) => {
	// Through the Timetable first, as the app opens: its grid's stylesheets
	// are then in the document.
	await open(page, '/timetable', { chosen: true })
	await page.locator('timetable-grid').waitFor({ timeout: 30_000 })
	await expect(page.locator('.prompt-card')).toHaveCount(0)
	await page.locator('.nav-tab[data-nav="my-artists"]').click()

	await expectCardAboveRows(page)

	// @spec components/infrastructure/fan/web/global/prompt-card "No card in the Tier view"
	// @spec components/infrastructure/fan/web/global/prompt-card "The card is back after the Tier view"
	await page.getByTestId('my-artists-swap').click()
	await expect(inRow(page, 'nearby')).toHaveCount(3)
	await expect(page.locator('.prompt-card')).toHaveCount(0)
	await page.getByTestId('my-artists-swap').click()
	await expectCardAboveRows(page)
})

/** What `element` resolves one of its artist's colours to. */
const artistColour = (element: Locator, name: string): Promise<string> =>
	element.evaluate((el, property) => {
		const probe = document.createElement('span')
		probe.style.color = `var(${property})`
		el.append(probe)
		const { color } = getComputedStyle(probe)
		probe.remove()
		return color
	}, name)

test(`@spec ${CAPABILITY} "One artist, one colour across views"`, async ({
	page,
}) => {
	const vaundy = ARTISTS.slice(1, 2)
	await open(page, '/my-artists', { chosen: true, artists: vaundy })
	const dot = page.locator('.hype-dot[data-active="true"]')
	await expect(dot).toHaveCount(1)
	await expect(dot).toHaveCSS(
		'background-color',
		await artistColour(dot, '--artist-accent'),
	)
	const set = await artistColour(dot, '--artist-card-fill-from')

	await page.goto('/my-artists?view=tier')

	// The dot and the Tier view's card take their colours from one set.
	// @spec components/infrastructure/fan/web/global/design-tokens "One artist, one set of colours"
	const card = page.locator('tier-view .tier-artist')
	await expect
		.poll(() => artistColour(card, '--artist-card-fill-from'))
		.toBe(set)
	await expect
		.poll(() => card.evaluate((el) => getComputedStyle(el).backgroundImage))
		.toContain(set)
})

test(`@spec ${CAPABILITY} "A lone card is not stretched"`, async ({ page }) => {
	await open(page, '/my-artists?view=tier', {
		chosen: true,
		artists: ARTISTS.slice(0, 1),
	})
	const card = await box(page.locator('[data-tier-row="nearby"] .tier-artist'))
	const row = await box(page.locator('[data-tier-row="nearby"]'))

	// As wide as its name needs: the rest of the line stays empty.
	expect(card.width).toBeLessThan(row.width / 2)
})

test(`@spec ${CAPABILITY} "A very long name"`, async ({ page }) => {
	const [first] = ARTISTS
	const long = { ...first, name: 'とても長いアーティスト名'.repeat(6) }
	await open(page, '/my-artists?view=tier', { chosen: true, artists: [long] })
	const card = page.locator('[data-tier-row="nearby"] .tier-artist')
	const row = await box(page.locator('[data-tier-row="nearby"]'))
	const { width } = await box(card)

	// As wide as the row, and no wider.
	expect(width).toBeGreaterThan(row.width * 0.9)
	expect(width).toBeLessThanOrEqual(row.width)
	const name = card.locator('.tier-artist-name')
	await expect(name).toHaveCSS('text-overflow', 'ellipsis')
	expect(await name.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(
		true,
	)
})

test(`@spec ${CAPABILITY} "First move to a row below the artist"`, async ({
	page,
}) => {
	// No level chosen yet: the guide moment opens edit mode.
	await open(page, '/my-artists?view=tier')
	await expect(page.locator('tier-view[data-editing]')).toHaveCount(1)
	const card = await box(
		page.locator('[data-tier-row="nearby"] .tier-artist').first(),
	)
	await settle(page, 'my-artists-route')
	await page.mouse.move(card.x + card.width / 2, card.y + card.height / 2)
	await page.mouse.down()
	await page.mouse.move(card.x + card.width / 2 + 20, card.y + card.height / 2)
	// The rows close into drop targets: aim once they stand still.
	await expect(page.locator('tier-view[data-moving]')).toHaveCount(1)
	await settle(page, 'tier-view')
	const excluded = await box(
		page.locator('[data-tier-row="excluded"] .tier-band'),
	)
	await page.mouse.move(
		excluded.x + excluded.width / 2,
		excluded.y + excluded.height / 2,
		{ steps: 8 },
	)
	await page.mouse.up()

	await expect(
		page.locator('[data-tier-row="excluded"] .tier-artist'),
	).toHaveCount(1)
	// The moment is over and used, edit mode with it, and Share is offered.
	await expect(page.locator('tier-view[data-editing]')).toHaveCount(0)
	await expect(page.getByTestId('tier-share')).toBeVisible()
	expect(
		await page.evaluate(() =>
			localStorage.getItem('guide.seen:myArtists.tier'),
		),
	).not.toBeNull()
})

test(`@spec ${CAPABILITY} "A few artists fill the screen"`, async ({
	page,
}) => {
	await open(page, '/my-artists?view=tier', { chosen: true })
	await expect(page.locator('[data-tier-row="excluded"]')).toBeVisible()

	const heights = await Promise.all(
		['away', 'nearby', 'home'].map(async (row) => {
			const rect = await page.locator(`[data-tier-row="${row}"]`).boundingBox()
			return rect?.height ?? 0
		}),
	)
	// The two rows with no artist get the same share of the room left over,
	// and each is taller than its band alone (about 40 px).
	expect(Math.abs(heights[0] - heights[2])).toBeLessThanOrEqual(1)
	expect(heights[0]).toBeGreaterThan(60)
	// The share button and the display name's control under it are in the lower
	// part of the screen, and the rows reach down to them: no blank page.
	const share = await page.getByTestId('tier-share').boundingBox()
	const name = await page.getByTestId('tier-display-name').boundingBox()
	expect(share?.y ?? 0).toBeGreaterThan(812 / 2)
	expect(name?.y ?? 0).toBeGreaterThan(560)
})

test(`@spec ${CAPABILITY} "An empty row names a drop only in edit mode"`, async ({
	page,
}) => {
	await open(page, '/my-artists?view=tier', { chosen: true })
	const hint = page.locator('tier-view .tier-empty')
	await expect(page.locator('[data-tier-row="excluded"]')).toBeVisible()

	// Browsing: an empty row is only its band.
	await expect(hint).toHaveCount(0)

	await enterEditMode(page)
	await expect(hint.first()).toBeVisible()
	await expect(hint.first()).toHaveText('ここにドロップ')
})

test(`@spec ${CAPABILITY} "Nothing leaves the turning view"`, async ({
	page,
}) => {
	// The elements each View Transition animates on their own.
	await page.addInitScript(() => {
		const seen: string[][] = []
		;(window as unknown as { __lifted: string[][] }).__lifted = seen
		const start = document.startViewTransition.bind(document)
		document.startViewTransition = ((arg: ViewTransitionUpdateCallback) => {
			const transition = start(arg)
			void transition.ready.then(() => {
				seen.push(
					document
						.getAnimations()
						.map(
							(a) =>
								(a.effect as KeyframeEffect | null)?.pseudoElement?.match(
									/::view-transition-group\((.+)\)/,
								)?.[1] ?? '',
						)
						.filter(Boolean),
				)
			})
			return transition
		}) as typeof document.startViewTransition
	})
	await open(page, '/my-artists', { chosen: true })
	await expect(page.locator('.artist-row')).toHaveCount(3, { timeout: 30_000 })
	const lifted = () =>
		page.evaluate(
			() => (window as unknown as { __lifted: string[][] }).__lifted,
		)

	await page.getByTestId('my-artists-swap').click()
	await expect.poll(async () => (await lifted()).length).toBe(1)
	await expect(page.locator('main[data-revealing="true"]')).toHaveCount(0)
	await page.getByTestId('my-artists-swap').click()
	await expect.poll(async () => (await lifted()).length).toBe(2)

	for (const names of await lifted()) {
		expect(names).toContain('discovery-view')
		expect(
			names.filter((n) => /^(artist-|tier-)/.test(n)),
			'named apart from the turning view',
		).toEqual([])
	}
})

test.describe('with many artists', () => {
	test.use({ viewport: { width: 360, height: 640 } })

	test(`@spec ${CAPABILITY} "A row of 30 artists is shorter"`, async ({
		page,
	}) => {
		await open(page, '/my-artists?view=tier', {
			artists: crowd(30),
			chosen: true,
		})
		await expect(inRow(page, 'nearby')).toHaveCount(30, { timeout: 30_000 })

		const row = await page.locator('[data-tier-row="nearby"]').boundingBox()
		expect(row?.height).toBeLessThan(890)
	})

	/** Drag the last card of NEARBY with the mouse as far as the first move. */
	async function lift(page: Page): Promise<{ x: number; y: number }> {
		await enterEditMode(page)
		const view = page.locator('tier-view')
		await view.evaluate((el) => {
			el.scrollTop = el.scrollHeight
		})
		const last = page.locator('[data-tier-row="nearby"] .tier-artist').last()
		await last.scrollIntoViewIfNeeded()
		const box = await last.boundingBox()
		if (!box) throw new Error('not on screen')
		const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
		await page.mouse.move(at.x, at.y)
		await page.mouse.down()
		await page.mouse.move(at.x + 12, at.y - 12, { steps: 3 })
		await expect(page.locator('tier-view[data-moving]')).toHaveCount(1)
		await expect
			.poll(() => page.evaluate(() => document.getAnimations().length))
			.toBe(0)
		return at
	}

	test(`@spec ${CAPABILITY} "A row out of view is reached"`, async ({
		page,
	}) => {
		await open(page, '/my-artists?view=tier', {
			artists: crowd(60),
			chosen: true,
		})
		await expect(inRow(page, 'nearby')).toHaveCount(60, { timeout: 30_000 })
		await lift(page)

		// All four rows are on the screen at once as drop targets.
		const view = await page.locator('tier-view').boundingBox()
		for (const row of ['away', 'nearby', 'home', 'excluded']) {
			const band = await page
				.locator(`[data-tier-row="${row}"] .tier-band`)
				.boundingBox()
			expect(band?.y).toBeGreaterThanOrEqual((view?.y ?? 0) - 1)
			expect((band?.y ?? 0) + (band?.height ?? 0)).toBeLessThanOrEqual(
				(view?.y ?? 0) + (view?.height ?? 0) + 1,
			)
		}
		const away = await page
			.locator('[data-tier-row="away"] .tier-band')
			.boundingBox()
		if (!away) throw new Error('no drop target')
		await page.mouse.move(away.x + away.width / 2, away.y + away.height / 2, {
			steps: 6,
		})
		await page.mouse.up()

		await expect(
			page.locator('[data-tier-row="away"] .tier-artist'),
		).toHaveCount(1)
		await expect(inRow(page, 'nearby')).toHaveCount(59)
	})

	test(`@spec ${CAPABILITY} "Dropping nowhere"`, async ({ page }) => {
		await open(page, '/my-artists?view=tier', {
			artists: crowd(60),
			chosen: true,
		})
		await expect(inRow(page, 'nearby')).toHaveCount(60, { timeout: 30_000 })
		await enterEditMode(page)
		const view = page.locator('tier-view')
		await view.evaluate((el) => {
			el.scrollTop = 400
		})
		const before = await view.evaluate((el) => el.scrollTop)
		const card = page.locator('[data-tier-row="nearby"] .tier-artist').nth(20)
		await card.scrollIntoViewIfNeeded()
		const scrolled = await view.evaluate((el) => el.scrollTop)
		const box = await card.boundingBox()
		if (!box) throw new Error('not on screen')
		await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
		await page.mouse.down()
		await page.mouse.move(box.x + 30, box.y - 10, { steps: 3 })
		await expect(page.locator('tier-view[data-moving]')).toHaveCount(1)
		// Over the page's header, outside every row.
		await page.mouse.move(180, 20, { steps: 6 })
		await page.mouse.up()

		await expect(page.locator('tier-view[data-moving]')).toHaveCount(0)
		await expect(inRow(page, 'nearby')).toHaveCount(60)
		expect(await view.evaluate((el) => el.scrollTop)).toBe(scrolled)
		expect(before).toBeGreaterThan(0)
	})
})

test(`@spec ${CAPABILITY} "Share after a move"`, async ({ page }) => {
	await open(page, '/my-artists?view=tier', { chosen: true })
	await expect(inRow(page, 'nearby')).toHaveCount(3, { timeout: 30_000 })
	await enterEditMode(page)

	await page.getByRole('button', { name: 'Vaundy' }).click()
	await page.getByTestId('tier-move-away').click()
	await expect(inRow(page, 'away')).toHaveText(['Vaundy'])
	await page.locator('.edit-action-bar').getByRole('button').click()

	await expect(page.getByTestId('tier-share')).toBeVisible()
	await expect(page.getByTestId('tier-share')).toBeEnabled({ timeout: 15_000 })
})

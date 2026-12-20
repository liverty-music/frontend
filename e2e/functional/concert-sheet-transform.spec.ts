import { concertWire } from '../support/concert-wire'
import { fakeId } from '../support/fake-id'
import { seedSignedInFan } from '../support/fan-shell'
import { flowShot } from '../support/flow-shot'
import { expect, type Locator, type Page, test } from '../support/test'
import { clickCard, localDate, openTimetable } from '../support/timetable'
import { welcomePreviewBody } from '../support/welcome-preview'

/**
 * The concert sheet grows from the card the fan taps and shrinks back into it
 * (Material 3's container transform), read from the animations the browser runs
 * on the View Transition's pseudo-elements.
 */

// The first page load compiles the app on the dev server; allow for it.
test.describe.configure({ timeout: 60_000 })
test.use({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' })

const SHEET = 'components/infrastructure/fan/web/global/concert-sheet'
const BOTTOM_SHEET = 'components/infrastructure/fan/web/global/bottom-sheet'
const TIMETABLE = 'components/infrastructure/fan/web/route/timetable'

interface Box {
	x: number
	y: number
	width: number
	height: number
}

interface Frame {
	at: number
	box: Box
	old: number
	new: number
}

interface Transform {
	direction: string | undefined
	/** When the last of its animations ends. */
	ends: number
	frames: Frame[]
}

declare global {
	interface Window {
		__transforms: Transform[]
	}
}

/**
 * Steps through every transform of the sheet as it starts: each animation is
 * paused and set to the same moments, the box and the two contents' opacities
 * are read, and the animations run on from the start.
 */
async function recordTransforms(page: Page): Promise<void> {
	await page.addInitScript(() => {
		window.__transforms = []
		const original = document.startViewTransition.bind(document)
		document.startViewTransition = ((update) => {
			const transition = original(update)
			const root = document.documentElement
			const direction = root.dataset.sheetTransform
			if (!direction) return transition
			void transition.ready
				.then(() => {
					const running = document
						.getAnimations()
						.filter((a) =>
							(a.effect as KeyframeEffect | null)?.pseudoElement?.includes(
								'(sheet-container)',
							),
						)
					const ends = Math.max(
						...running.map((a) =>
							Number(a.effect?.getComputedTiming().endTime ?? 0),
						),
					)
					const read = (name: string) =>
						getComputedStyle(root, `::view-transition-${name}(sheet-container)`)
					const frames: Frame[] = []
					for (const a of running) a.pause()
					for (let at = 0; at <= ends; at += 25) {
						for (const a of running) a.currentTime = Math.min(at, ends - 0.01)
						const group = read('group')
						const move = new DOMMatrix(group.transform)
						frames.push({
							at,
							box: {
								x: move.e,
								y: move.f,
								width: Number.parseFloat(group.width),
								height: Number.parseFloat(group.height),
							},
							old: Number(read('old').opacity),
							new: Number(read('new').opacity),
						})
					}
					window.__transforms.push({ direction, ends, frames })
					for (const a of running) {
						a.currentTime = 0
						a.play()
					}
				})
				.catch((error) => console.error('transform not recorded:', error))
			return transition
		}) as typeof document.startViewTransition
	})
}

const transforms = (page: Page) => page.evaluate(() => window.__transforms)

async function transform(page: Page, n: number): Promise<Transform> {
	await expect
		.poll(async () => (await transforms(page)).length, {
			message: `the sheet's transform ${n} has not run`,
		})
		.toBe(n)
	return (await transforms(page))[n - 1]
}

const sheetBody = (page: Page) => page.locator('concert-sheet .sheet-body')
const closeButton = (page: Page) => page.getByTestId('concert-sheet-close')

/** No transform runs any more: what is on screen is the page itself. */
async function settled(page: Page): Promise<void> {
	await page.waitForFunction(
		() =>
			document.documentElement.dataset.sheetTransform === undefined &&
			document.documentElement.dataset.screenChange === undefined,
	)
}

async function boxOf(locator: Locator): Promise<Box> {
	const box = await locator.boundingBox()
	if (!box) throw new Error('no box on screen')
	return box
}

function expectBox(actual: Box, expected: Box): void {
	for (const side of ['x', 'y', 'width', 'height'] as const) {
		expect(Math.abs(actual[side] - expected[side]), side).toBeLessThan(1.5)
	}
}

const SCREEN: Box = { x: 0, y: 0, width: 390, height: 844 }

/** The card's content goes out and the sheet's comes in, never both opaque. */
function expectFadeThrough(recorded: Transform): void {
	const first = recorded.frames[0]
	const last = recorded.frames.at(-1) as Frame
	expect([first.old, first.new]).toEqual([1, 0])
	expect(last.old).toBeCloseTo(0, 2)
	expect(last.new).toBeCloseTo(1, 2)
	for (const frame of recorded.frames) {
		expect(Math.min(frame.old, frame.new), `at ${frame.at} ms`).toBeLessThan(1)
	}
}

/** Tap `card`: the sheet grows out of its box until it fills the screen. */
async function expectGrowsFrom(page: Page, card: Locator): Promise<void> {
	await card.scrollIntoViewIfNeeded()
	await clickCard(card)
	const recorded = await transform(page, 1)
	const box = await boxOf(card)
	expect(recorded.direction).toBe('open')
	expect(recorded.ends).toBeGreaterThan(0)
	expect(recorded.ends).toBeLessThanOrEqual(500)
	expectBox(recorded.frames[0].box, box)
	expectBox((recorded.frames.at(-1) as Frame).box, SCREEN)
	expectFadeThrough(recorded)
	await settled(page)
	expectBox(await boxOf(sheetBody(page)), SCREEN)
	// The card's place stays empty.
	await expect(card).toHaveCSS('visibility', 'hidden')
}

/** Close with the button: the sheet shrinks into the card, which is back. */
async function expectShrinksInto(page: Page, card: Locator): Promise<void> {
	await closeButton(page).click()
	const recorded = await transform(page, 2)
	expect(recorded.direction).toBe('close')
	expect(recorded.ends).toBeGreaterThan(0)
	expect(recorded.ends).toBeLessThanOrEqual(400)
	expectBox(recorded.frames[0].box, SCREEN)
	expectBox((recorded.frames.at(-1) as Frame).box, await boxOf(card))
	expectFadeThrough(recorded)
	await settled(page)
	await expect(sheetBody(page)).toBeHidden()
	await expect(card).toHaveCSS('visibility', 'visible')
}

/**
 * Drag a finger down from the sheet's top bar by `distance` px and lift it;
 * `held` runs while the finger is still down.
 */
async function pullDown(
	page: Page,
	distance: number,
	held?: () => Promise<void>,
): Promise<void> {
	const cdp = await page.context().newCDPSession(page)
	const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', y?: number) =>
		cdp.send('Input.dispatchTouchEvent', {
			type,
			touchPoints: y === undefined ? [] : [{ x: 195, y }],
		})
	const frame = () =>
		page.evaluate(() => new Promise((r) => requestAnimationFrame(r)))
	const steps = 20
	// Chromium keeps the first 15 px of a touch for telling a tap from a drag.
	const travel = distance + 15
	await touch('touchStart', 32)
	for (let i = 1; i <= steps; i++) {
		await touch('touchMove', Math.round(32 + (travel * i) / steps))
		await frame()
	}
	await held?.()
	// The finger rests before it leaves. Released while still moving, it flicks
	// the sheet, and a flick closes it from a shorter way too.
	for (let i = 0; i < 8; i++) await frame()
	await touch('touchEnd')
}

const firstCard = (page: Page) => page.locator('[data-live-card]').first()

test(`@spec ${SHEET} "Container transform from a Timetable card"`, async ({
	page,
}) => {
	await recordTransforms(page)
	await openTimetable(page)
	await expectGrowsFrom(page, firstCard(page))
	// @spec components/infrastructure/fan/web/global/concert-sheet "Closing back into the card"
	await expectShrinksInto(page, firstCard(page))
	// The focus is back on the card.
	await expect(firstCard(page)).toBeFocused()
})

test(`@spec ${SHEET} "Container transform from the Concerts view"`, async ({
	page,
}) => {
	await recordTransforms(page)
	await seedSignedInFan(page)
	await page.route('**/*ConcertService/ListByLocation', (route) =>
		route.fulfill({
			status: 200,
			contentType: 'application/json',
			body: JSON.stringify(
				concertWire({
					groups: [
						{
							date: localDate(1),
							home: [
								{
									id: { value: fakeId('nearby') },
									performers: [
										{
											id: { value: fakeId('artist') },
											name: { value: 'NEARBY BAND' },
											mbid: { value: '' },
										},
									],
									series: {
										id: { value: fakeId('series') },
										title: { value: 'Live' },
									},
									localDate: localDate(1),
									venue: {
										name: { value: 'Zepp' },
										adminArea: { value: 'JP-13' },
									},
								},
							],
							nearby: [],
							away: [],
						},
					],
				}),
			),
		}),
	)
	await page.goto('/discovery?view=concerts')
	const card = page.locator('discovery-concerts [data-live-card]').first()
	await expect(card).toBeVisible({ timeout: 30_000 })
	await settled(page)
	await expectGrowsFrom(page, card)
	await expectShrinksInto(page, card)
})

test(`@spec ${SHEET} "Container transform on Welcome"`, async ({ page }) => {
	await recordTransforms(page)
	await page.route('**/liverty_music.rpc.**', (route) =>
		route.fulfill({
			status: 200,
			contentType: 'application/json',
			body: route.request().url().includes('ListByArtists')
				? welcomePreviewBody()
				: '{}',
		}),
	)
	await page.goto('/welcome')
	const notification = page.getByTestId('welcome-demo-notification')
	await notification.scrollIntoViewIfNeeded({ timeout: 30_000 })
	const card = page.locator('.welcome-demo-timetable [data-live-card]').first()
	await expect(card).toBeVisible({ timeout: 15_000 })
	// @spec components/infrastructure/fan/web/route/welcome "A card opens the concert sheet"
	await expectGrowsFrom(page, card)
	await expect(sheetBody(page)).toContainText('Concert 1')
	await expectShrinksInto(page, card)
})

test(`@spec ${SHEET} "Opened from a link"`, async ({ page }) => {
	await recordTransforms(page)
	await openTimetable(page)
	await page.goto(`/timetable?concert=${fakeId('h-1')}`)
	await expect(sheetBody(page)).toBeInViewport({ ratio: 1, timeout: 15_000 })
	expectBox(await boxOf(sheetBody(page)), SCREEN)
	await expect(closeButton(page)).toHaveAccessibleName(/^(閉じる|Close)$/)
	await closeButton(page).click()
	await expect(sheetBody(page)).toBeHidden()
	await expect(firstCard(page)).toHaveCSS('visibility', 'visible')
	expect(await transforms(page)).toEqual([])
})

test.describe('with reduced motion', () => {
	test.use({ reducedMotion: 'reduce' })

	test(`@spec ${SHEET} "Reduced motion"`, async ({ page }) => {
		await recordTransforms(page)
		await openTimetable(page)
		const entry = page.evaluate(
			() =>
				new Promise<{ name: string; duration: number; top: number }>(
					(resolve) =>
						document.addEventListener(
							'animationstart',
							(e) => {
								const el = e.target as HTMLElement
								if (!el.matches('concert-sheet .sheet-body')) return
								const [a] = el.getAnimations()
								resolve({
									name: e.animationName,
									duration: Number(a.effect?.getComputedTiming().endTime),
									top: el.getBoundingClientRect().top,
								})
							},
							true,
						),
				),
		)
		await clickCard(firstCard(page))
		const { name, duration, top } = await entry
		expect(name).toBe('fade-from-clear')
		expect(duration).toBeLessThanOrEqual(100)
		// At its resting place from the start.
		expect(top).toBe(0)
		expect(await transforms(page)).toEqual([])

		await closeButton(page).click()
		const closing = await transform(page, 1)
		expect(closing.ends).toBeGreaterThan(0)
		expect(closing.ends).toBeLessThanOrEqual(100)
		for (const frame of closing.frames) expectBox(frame.box, SCREEN)
		expect(closing.frames[0].old).toBe(1)
		expect((closing.frames.at(-1) as Frame).old).toBeCloseTo(0, 2)
		await settled(page)
		await expect(firstCard(page)).toHaveCSS('visibility', 'visible')
	})
})

test(`@spec ${BOTTOM_SHEET} "Covering the navigation bar"`, async ({
	page,
}) => {
	await openTimetable(page)
	await clickCard(firstCard(page))
	await settled(page)
	await expect(sheetBody(page)).toBeInViewport({ ratio: 1 })
	// Every point of the screen, the navigation bar's included, is the sheet's.
	const outside = await page.evaluate(() => {
		const points: string[] = []
		for (let y = 2; y < innerHeight; y += 20)
			for (let x = 2; x < innerWidth; x += 20) {
				const hit = document.elementFromPoint(x, y)
				if (!hit?.closest('concert-sheet')) points.push(`${x},${y}`)
			}
		return points
	})
	expect(outside).toEqual([])
})

test.describe('by touch', () => {
	test.use({ hasTouch: true })

	test(`@spec ${BOTTOM_SHEET} "Swipe down still closes it"`, {
		tag: '@flow',
	}, async ({ page }) => {
		await recordTransforms(page)
		await openTimetable(page)
		const card = firstCard(page)
		await flowShot(page, 'Timetable')
		await clickCard(card)
		await settled(page)
		await flowShot(page, 'The concert sheet, grown from the card')
		await expect(card).toHaveCSS('visibility', 'hidden')
		await expect(page).toHaveURL(/[?&]concert=/)

		// @spec components/infrastructure/fan/web/global/concert-sheet "Touch drag below threshold keeps sheet open"
		await pullDown(page, 60)
		await expect
			.poll(async () => Math.round((await boxOf(sheetBody(page))).y))
			.toBe(0)
		expect(await transforms(page)).toHaveLength(1)

		// @spec components/infrastructure/fan/web/global/concert-sheet "Touch drag exceeding threshold closes sheet"
		// @spec components/infrastructure/fan/web/route/timetable "Dismiss sheet via swipe down"
		await pullDown(page, 400, () =>
			flowShot(page, 'Pulled down: the place of the card is empty'),
		)
		const closing = await transform(page, 2)
		// It shrinks from where the finger left it.
		expect(closing.frames[0].box.y).toBeGreaterThan(100)
		expectBox((closing.frames.at(-1) as Frame).box, await boxOf(card))
		await settled(page)
		await expect(sheetBody(page)).toBeHidden()
		await expect(card).toHaveCSS('visibility', 'visible')
		await expect(page).not.toHaveURL(/[?&]concert=/)
		await flowShot(page, 'Back on the Timetable, the card in its place')
	})
})

test('a swipe while the sheet still grows leaves it open and in place', async ({
	page,
}) => {
	await recordTransforms(page)
	await openTimetable(page)
	await clickCard(firstCard(page))
	await page.waitForFunction(
		() =>
			document.documentElement.dataset.sheetTransform === 'open' &&
			document.querySelector('concert-sheet :popover-open') !== null,
	)
	await pullDown(page, 500)
	await settled(page)
	await expect
		.poll(async () => Math.round((await boxOf(sheetBody(page))).y))
		.toBe(0)

	// The next one closes it as usual.
	await pullDown(page, 400)
	await expect(sheetBody(page)).toBeHidden()
	await expect(page).not.toHaveURL(/[?&]concert=/)
})

test(`@spec ${TIMETABLE} "Dismiss sheet with the close button or Escape"`, async ({
	page,
}) => {
	await recordTransforms(page)
	await openTimetable(page)
	for (const [n, close] of [
		() => closeButton(page).click(),
		() => page.keyboard.press('Escape'),
	].entries()) {
		await clickCard(firstCard(page))
		await transform(page, n * 2 + 1)
		await settled(page)
		await close()
		const closing = await transform(page, n * 2 + 2)
		expect(closing.direction).toBe('close')
		await settled(page)
		await expect(sheetBody(page)).toBeHidden()
		await expect(page).toHaveURL(/\/timetable$/)
	}
})

test(`@spec ${TIMETABLE} "Dismiss sheet via browser back button"`, async ({
	page,
}) => {
	await recordTransforms(page)
	await openTimetable(page)
	await clickCard(firstCard(page))
	await transform(page, 1)
	await settled(page)
	await page.goBack()
	expect((await transform(page, 2)).direction).toBe('close')
	await settled(page)
	await expect(sheetBody(page)).toBeHidden()
	await expect(firstCard(page)).toHaveCSS('visibility', 'visible')
	await expect(page).toHaveURL(/\/timetable$/)
})

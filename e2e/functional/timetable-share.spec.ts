import { writeFile } from 'node:fs/promises'

import { concertWire } from '../support/concert-wire'
import { FAN_SUB } from '../support/fan-auth'
import {
	box,
	fab,
	fabItems,
	intersects,
	openShell,
	seedSignedInFan,
	settle,
} from '../support/fan-shell'
import { flowShot } from '../support/flow-shot'
import { enableAnalytics, named, recordPostHog } from '../support/posthog'
import { expect, type Page, test } from '../support/test'

// The first page load compiles the app on the dev server; allow for it.
test.describe.configure({ timeout: 60_000 })
test.use({ viewport: { width: 390, height: 844 }, locale: 'ja-JP' })

/**
 * A fan shares the live lineup: the action menu's item, the preview, and the
 * images the browser draws, handed to the share sheet on a phone and
 * downloaded on a desktop browser without file sharing. The backend is mocked.
 */

const ROUTE = 'components/infrastructure/fan/web/route/timetable'

const ARTISTS = [
	['00000000-0000-4000-8000-a00000000001', 'YOASOBI'],
	['00000000-0000-4000-8000-a00000000002', 'Vaundy'],
	['00000000-0000-4000-8000-a00000000003', 'ずっと真夜中でいいのに。'],
	[
		'00000000-0000-4000-8000-a00000000004',
		'THE ORAL CIGARETTES with Special Guest Orchestra',
	],
] as const

const VENUES = [
	'Zepp DiverCity',
	'日本武道館',
	'さいたまスーパーアリーナ',
	'大阪城ホール',
	'Zepp Haneda (TOKYO)',
	'横浜アリーナ',
]

/**
 * Nine upcoming concerts of the year the live lineup shows, the first with two
 * performers. In December that is next year, so the dates start in January.
 */
function nineConcerts() {
	const performer = (i: number) => {
		const [id, name] = ARTISTS[i % ARTISTS.length]
		return { id: { value: id }, name: { value: name } }
	}
	const today = new Date()
	const first =
		today.getMonth() === 11 ? new Date(today.getFullYear() + 1, 0, 10) : today
	return {
		groups: Array.from({ length: 9 }, (_, i) => {
			const day = new Date(first)
			day.setDate(day.getDate() + i + 1)
			const date = {
				year: day.getFullYear(),
				month: day.getMonth() + 1,
				day: day.getDate(),
			}
			return {
				date: { value: date },
				home: [
					{
						id: { value: concertId(i) },
						performers: i === 0 ? [performer(0), performer(1)] : [performer(i)],
						series: { title: { value: 'Tour' } },
						localDate: { value: date },
						venue: {
							name: { value: VENUES[i % VENUES.length] },
							adminArea: { value: 'JP-13' },
						},
					},
				],
				nearby: [],
				away: [],
			}
		}),
	}
}

const concertId = (i: number) => `00000000-0000-4000-8000-c1000000000${i}`

/** The fan has paid for the first three concerts and tracks two more. */
const JOURNEYS = Array.from({ length: 5 }, (_, i) => ({
	userId: { value: FAN_SUB },
	eventId: { value: concertId(i) },
	status:
		i < 3 ? 'TICKET_JOURNEY_STATUS_PAID' : 'TICKET_JOURNEY_STATUS_TRACKING',
}))

async function openTimetable(
	page: Page,
	journeys: unknown[] = JOURNEYS,
): Promise<void> {
	await seedSignedInFan(
		page,
		{ language: 'ja' },
		{
			'FollowService/List': {
				artists: ARTISTS.map(([id, name]) => ({
					artist: { id: { value: id }, name: { value: name } },
					hype: 4,
				})),
			},
			'ConcertService/ListFollowed': concertWire(nineConcerts()),
			'TicketJourneyService/List': { journeys },
			'TicketJourneyService/SetStatus': {},
		},
	)
	await openShell(page, '/timetable')
	await expect(page.locator('concert-card').first()).toBeVisible()
}

async function openArc(page: Page): Promise<void> {
	await fab(page).click()
	await expect(fab(page)).toHaveAttribute('aria-expanded', 'true')
	await settle(page, 'action-menu')
}

const shareItem = (page: Page) =>
	page.locator('action-menu .fab-item[data-action-id="share"]')

const sheet = (page: Page) => page.getByTestId('share-preview')
const shareButton = (page: Page) => page.getByTestId('share-preview-share')

test(
	`@spec ${ROUTE} "Share the live lineup"`,
	{ tag: '@flow' },
	async ({ page }) => {
		// The share sheet is the system's, outside the page: keep what it gets.
		await page.addInitScript(() => {
			navigator.canShare = () => true
			navigator.share = async (data) => {
				const shared = await Promise.all(
					(data?.files ?? []).map(
						(file) =>
							new Promise((done) => {
								const reader = new FileReader()
								reader.onload = () =>
									done({ name: file.name, image: reader.result })
								reader.readAsDataURL(file)
							}),
					),
				)
				Object.assign(window, { shared: { url: data?.url, files: shared } })
			}
		})
		await enableAnalytics(page)
		const events = await recordPostHog(page)
		await openTimetable(page)
		await openArc(page)
		await flowShot(page, 'Timetable: the share action in the menu')

		await shareItem(page).click()
		await expect(sheet(page)).toHaveAttribute('data-state', 'ready', {
			timeout: 15_000,
		})
		await expect(sheet(page).locator('img')).toHaveCount(2)
		await flowShot(page, 'Share preview: the poster and the timetable')
		await shareButton(page).click()

		type Shared = { url: string; files: { name: string; image: string }[] }
		const shared = () =>
			page.evaluate(() => (window as { shared?: Shared }).shared)
		await expect.poll(shared, { timeout: 15_000 }).toBeTruthy()
		const { url, files } = (await shared()) as Shared
		expect(url).toContain('/welcome?utm_source=share')
		expect(url).toContain('utm_campaign=timetable')
		// The poster alone is chosen at first.
		expect(files.map((f) => f.name)).toEqual(['liverty-lineup-poster.png'])
		const png = Buffer.from(files[0].image.split(',')[1], 'base64')
		// The PNG's own width, from its header.
		expect(png.readUInt32BE(16)).toBe(1080)
		await writeFile(test.info().outputPath('lineup-poster.png'), png)
		// One share event, with what was shared.
		await expect
			.poll(() => named(events, 'timetable.shared').length, { timeout: 30_000 })
			.toBe(1)
		expect(named(events, 'timetable.shared')[0].properties).toMatchObject({
			outcome: 'completed',
			images: 'poster',
			concert_count: 5,
		})
	},
)

test(`@spec ${ROUTE} "The third stub"`, { tag: '@flow' }, async ({ page }) => {
	await page.addInitScript(() => {
		navigator.canShare = () => true
		navigator.share = async (data) => {
			Object.assign(window, {
				shared: (data?.files ?? []).map((file) => file.name),
			})
		}
	})
	await openTimetable(page, [])
	// The server keeps what is saved, so the Timetable reads it back.
	const saved: unknown[] = []
	await page.route('**/*TicketJourneyService/SetStatus', async (route) => {
		const { eventId, status } = route.request().postDataJSON()
		saved.push({ userId: { value: FAN_SUB }, eventId, status })
		await route.fulfill({ json: {} })
	})
	await page.route('**/*TicketJourneyService/List', (route) =>
		route.fulfill({ json: { journeys: saved } }),
	)
	await openArc(page)
	await shareItem(page).click()

	await expect(page).toHaveURL(/\/timetable\/pick$/)
	const stubs = page.locator('.pick-stub')
	const top = page.locator('tear-ticket .tear-ticket-card:not([data-under])')
	await expect(top).toBeVisible()
	await flowShot(page, 'Picking concerts: the stack of tickets')
	for (let i = 1; i <= 2; i++) {
		await top.locator('.tear-ticket-stub').click()
		await expect(stubs).toHaveCount(i)
	}
	await top.locator('.tear-ticket-stub').click()

	const share = page.getByTestId('pick-share')
	await expect(share).toBeEnabled({ timeout: 15_000 })
	await flowShot(page, 'Picking concerts: the poster')
	await share.click()
	await expect
		.poll(() => page.evaluate(() => (window as { shared?: string[] }).shared))
		.toEqual(['liverty-lineup-poster.png'])

	// @spec components/infrastructure/fan/web/route/timetable "Going back"
	await page.locator('timetable-pick-route .pick-icon').first().click()
	await expect(page).toHaveURL(/\/timetable$/)
	// Went back in history: Back from here does not lead to the pick screen.
	expect(await page.evaluate(() => window.navigation.canGoForward)).toBe(true)
	await expect(page.locator('concert-card').first()).toBeVisible()
	await expect(
		page.locator('concert-card [data-journey-status="tracking"]'),
	).toHaveCount(3)
	expect(saved).toHaveLength(3)
})

// The stage's size sets the tickets' scale. Were the scale to change the stage's
// size in turn, the browser would report "ResizeObserver loop completed with
// undelivered notifications" as an error, and the error banner would open.
for (const [width, height] of [
	[1280, 632],
	[375, 667],
]) {
	test.describe(`the screen for picking concerts at ${width}x${height}`, () => {
		test.use({ viewport: { width, height } })

		test(`opens on three stubs without an error (${width}x${height})`, async ({
			page,
		}) => {
			await page.addInitScript(() => {
				window.addEventListener('error', (event) => {
					const seen = window as { errorEvents?: string[] }
					seen.errorEvents = [...(seen.errorEvents ?? []), event.message]
				})
			})
			await openTimetable(page)
			await page.goto('/timetable/pick')
			await expect(page.locator('.pick-place tear-stub')).toHaveCount(3)
			await expect(page.locator('.pick-to-poster')).toBeVisible()
			await expect(
				page.locator('tear-ticket .tear-ticket-card:not([data-under])'),
			).toBeVisible()
			await settle(page, 'timetable-pick-route')

			expect(
				await page.evaluate(
					() => (window as { errorEvents?: string[] }).errorEvents ?? [],
				),
			).toEqual([])
			await expect(page.locator('error-banner .error-content')).toBeHidden()
		})
	})
}

test.describe('on a desktop browser without file sharing', () => {
	test.use({ viewport: { width: 1280, height: 800 } })

	test(`@spec components/infrastructure/fan/web/global/share-preview "Browser that cannot share files"`, async ({
		page,
	}) => {
		await page.addInitScript(() => {
			navigator.canShare = () => false
		})
		await openTimetable(page)
		await openArc(page)
		await shareItem(page).click()
		await expect(sheet(page)).toHaveAttribute('data-state', 'ready', {
			timeout: 15_000,
		})
		// Both images: the timetable is chosen beside the poster.
		await sheet(page).getByRole('checkbox').nth(1).check()
		await flowShot(page, 'Share preview on a desktop browser')

		const downloads: string[] = []
		page.on('download', (file) => downloads.push(file.suggestedFilename()))
		await shareButton(page).click()

		await expect
			.poll(() => downloads.toSorted(), { timeout: 15_000 })
			.toEqual(['liverty-lineup-poster.png', 'liverty-lineup-timetable.png'])
		await expect(sheet(page)).toBeHidden()
	})
})

// With the share item the menu holds five: they must still not collide on the
// narrowest screen.
for (const width of [320, 390]) {
	test.describe(`the action menu at ${width}px`, () => {
		test.use({ viewport: { width, height: 700 } })

		test(`@spec components/infrastructure/fan/web/global/action-menu "Labels never overlap icons" (with share, ${width}px)`, async ({
			page,
		}) => {
			await openTimetable(page)
			await openArc(page)
			const items = []
			for (const item of await fabItems(page).all()) {
				items.push({
					id: await item.getAttribute('data-action-id'),
					icon: await box(item),
					label: await box(item.locator('.fab-item-label')),
				})
			}
			await writeFile(
				test.info().outputPath('action-menu.png'),
				await page.screenshot(),
			)

			expect(items.map((i) => i.id)).toEqual([
				'beam',
				'filter',
				'share',
				'help',
				'settings',
			])
			for (const item of items) {
				for (const other of items) {
					if (other === item) continue
					expect(intersects(item.label, other.icon)).toBe(false)
					expect(intersects(item.label, other.label)).toBe(false)
					// The targets are circles 48 px across (their corners take no
					// tap): apart when their centres are.
					expect(
						Math.hypot(item.icon.x - other.icon.x, item.icon.y - other.icon.y),
					).toBeGreaterThanOrEqual(48)
				}
				for (const b of [item.icon, item.label]) {
					expect(b.x).toBeGreaterThanOrEqual(16)
					expect(b.x + b.width).toBeLessThanOrEqual(width - 16)
					expect(b.y).toBeGreaterThanOrEqual(16)
				}
			}
		})
	})
}

import { writeFile } from 'node:fs/promises'
import { concertWire } from '../support/concert-wire'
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
import { expect, type Page, test } from '../support/test'

// The first page load compiles the app on the dev server; allow for it.
test.describe.configure({ timeout: 60_000 })
test.use({ viewport: { width: 390, height: 844 }, locale: 'ja-JP' })

/**
 * A fan shares the timetable: the action menu's item, and the image the
 * browser draws, handed to the share sheet on a phone and downloaded on a
 * desktop browser without file sharing. The backend is mocked.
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

/** Nine upcoming concerts, one a week, the first with two performers. */
function nineConcerts() {
	const performer = (i: number) => {
		const [id, name] = ARTISTS[i % ARTISTS.length]
		return { id: { value: id }, name: { value: name } }
	}
	return {
		groups: Array.from({ length: 9 }, (_, i) => {
			const day = new Date()
			day.setDate(day.getDate() + 7 * (i + 1))
			const date = {
				year: day.getFullYear(),
				month: day.getMonth() + 1,
				day: day.getDate(),
			}
			return {
				date: { value: date },
				home: [
					{
						id: { value: `00000000-0000-4000-8000-c1000000000${i}` },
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

async function openTimetable(page: Page): Promise<void> {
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

test(`@spec ${ROUTE} "Share the timetable"`, { tag: '@flow' }, async ({
	page,
}) => {
	// The share sheet is the system's, outside the page: keep what it gets.
	await page.addInitScript(() => {
		navigator.canShare = () => true
		navigator.share = async (data) => {
			const file = data?.files?.[0]
			if (!file) return
			const reader = new FileReader()
			reader.onload = () => {
				Object.assign(window, {
					shared: { url: data.url, image: reader.result },
				})
			}
			reader.readAsDataURL(file)
		}
	})
	await openTimetable(page)
	await openArc(page)
	await flowShot(page, 'Timetable: the share action in the menu')

	await shareItem(page).click()

	const shared = () =>
		page.evaluate(
			() => (window as { shared?: { url: string; image: string } }).shared,
		)
	await expect.poll(shared, { timeout: 15_000 }).toBeTruthy()
	const { url, image } = (await shared()) as { url: string; image: string }
	expect(url).toContain('/welcome?utm_source=share')
	expect(url).toContain('utm_campaign=timetable')
	const png = Buffer.from(image.split(',')[1], 'base64')
	// The PNG's own width, from its header.
	expect(png.readUInt32BE(16)).toBe(1080)
	await writeFile(test.info().outputPath('timetable-share.png'), png)
})

test.describe('on a desktop browser without file sharing', () => {
	test.use({ viewport: { width: 1280, height: 800 } })

	test(`@spec ${ROUTE} "Browser that cannot share files"`, async ({ page }) => {
		await page.addInitScript(() => {
			navigator.canShare = () => false
		})
		await openTimetable(page)
		await openArc(page)

		const download = page.waitForEvent('download')
		await shareItem(page).click()

		const file = await download
		expect(file.suggestedFilename()).toBe('liverty-timetable.png')
		await file.saveAs(test.info().outputPath('timetable-download.png'))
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
					expect(intersects(item.icon, other.icon)).toBe(false)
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

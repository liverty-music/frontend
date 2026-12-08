import { readFileSync, writeFileSync } from 'node:fs'
import sharp from 'sharp'
import { instantToWall } from '../../shared/lib/zoned-time/zoned-time'
import { fakeId } from '../support/fake-id'
import { FAN_SUB, type FanRpcAnswer } from '../support/fan-auth'
import { seedSignedInFan } from '../support/fan-shell'
import {
	FIXTURE_PATH,
	type InstallScreenshotData,
	type WireConcert,
	type WireGroup,
} from '../support/install-screenshot-data'
import { expect, type Page, test } from '../support/test'

/**
 * Renders the screenshots of the install dialog (`public/install-screenshots/`,
 * listed in the web app manifest) from the data captured in `FIXTURE_PATH`:
 * `npm run screenshots:install`. It rewrites committed images, so it is a
 * generator run by hand and not a `.spec.ts` of the e2e suite.
 *
 * @spec components/infrastructure/fan/web/global/app-shell "Screenshots carry no fan's data"
 */

const data = JSON.parse(
	readFileSync(FIXTURE_PATH, 'utf8'),
) as InstallScreenshotData
const capturedAt = new Date(data.capturedAt)
const previewNames = new Set(data.previewArtists.map((a) => a.name))
const fieldNames = data.discoveryArtists.map((a) => a.name.value)

/** The guide moments a returning fan has already seen. */
const GUIDE_MOMENTS = [
	'discovery.follow',
	'discovery.swap',
	'concerts.filter',
	'sheet.notify',
	'myArtists.hype',
]

/** A screenshot over this size is quantised to a palette. */
const MAX_BYTES = 500_000

const LANES = ['home', 'nearby', 'away'] as const

/** `YYYYMMDD` of a wire date, for ordering and comparison. */
function dayOf({ value }: WireGroup['date']): number {
	return value.year * 10_000 + value.month * 100 + value.day
}

/** The day the data was captured, at the Venues (all in Japan). */
const captureDay = (() => {
	const { year, month, day } = instantToWall(capturedAt, 'Asia/Tokyo')
	return year * 10_000 + month * 100 + day
})()

/** The shows a signed-in fan's screens list: those not yet past. */
const upcoming = data.shows.groups.filter((g) => dayOf(g.date) >= captureDay)

const concertsOf = (group: WireGroup): WireConcert[] =>
	LANES.flatMap((lane) => group[lane] ?? [])

/** Start time as a sortable number; an unknown one sorts after known ones. */
function startOf(concert: WireConcert): number {
	const time = concert.event.startTime?.value
	if (!time) return Number.POSITIVE_INFINITY
	return (time.hours ?? 0) * 60 + (time.minutes ?? 0)
}

/**
 * One unread `new_concerts` notification per preview artist with upcoming
 * shows, newest first, as the backend renders it (usecase
 * `notification/notify-new-concerts`).
 */
function newConcertNotifications() {
	const matched = data.previewArtists.flatMap(({ id, name }) => {
		const concerts = upcoming
			.flatMap((g) =>
				concertsOf(g).map((concert) => ({ concert, day: dayOf(g.date) })),
			)
			.filter(({ concert }) => concert.artistIds.some((a) => a.value === id))
			.sort(
				(a, b) =>
					a.day - b.day ||
					startOf(a.concert) - startOf(b.concert) ||
					a.concert.event.id.value.localeCompare(b.concert.event.id.value),
			)
		const earliest = concerts[0]?.concert
		return earliest ? [{ id, name, earliest, count: concerts.length }] : []
	})
	return matched.map(({ id, name, earliest, count }, i) => {
		const series = data.shows.series.find(
			(s) => s.id.value === earliest.event.seriesId.value,
		)
		if (!series) throw new Error(`no series of ${earliest.event.id.value}`)
		const notificationId = fakeId(`notification-${id}`)
		const eventId = earliest.event.id.value
		return {
			id: { value: notificationId },
			userId: { value: FAN_SUB },
			type: 'NOTIFICATION_TYPE_NEW_CONCERTS',
			message: {
				title: name,
				body: `新着ライブが${count}件発表されたよ!!\n${series.title.value}`,
				tag: `concert-${id}`,
				data: {
					url: series.organizerId
						? `/concerts/${eventId}`
						: `/timetable?concert=${eventId}`,
					notification_id: notificationId,
					type: 'new_concerts',
				},
			},
			// Twelve minutes ago, then one more hour for each older one.
			createTime: new Date(
				capturedAt.getTime() - (12 + i * 60) * 60_000,
			).toISOString(),
		}
	})
}

/** Boot the app at `path` as a returning fan whose RPCs `answers` gives. */
async function openAsReturningFan(
	page: Page,
	path: string,
	answers: Record<string, FanRpcAnswer>,
): Promise<void> {
	await page.clock.setFixedTime(capturedAt)
	await page.addInitScript((moments) => {
		for (const id of moments) localStorage.setItem(`guide.seen:${id}`, '1')
		localStorage.setItem('guide.discoveryViewSwapped', '1')
	}, GUIDE_MOMENTS)
	await seedSignedInFan(page, { language: 'ja' }, answers)
	await page.goto(path)
}

/**
 * Check that the screen names only `allowed` artists and covers nothing with a
 * banner or dialog, wait for it to come to rest, and write its screenshot.
 */
async function shoot(
	page: Page,
	file: string,
	artistNames: string[],
	allowed: ReadonlySet<string> = previewNames,
): Promise<void> {
	expect(artistNames.length).toBeGreaterThan(0)
	expect(artistNames.filter((name) => !allowed.has(name))).toEqual([])
	await expect(
		page.locator('pwa-install-banner aside.bottom-banner:visible'),
	).toHaveCount(0)
	await expect(
		page.locator('signup-prompt-banner aside.bottom-banner:visible'),
	).toHaveCount(0)
	await expect(page.locator('dialog:visible')).toHaveCount(0)
	await expect(page.locator('snack-bar .snack-item')).toHaveCount(0)
	await page.waitForFunction(() =>
		[...document.images].every((image) => image.complete),
	)
	await page.evaluate(() => document.fonts.ready)
	// Motions that end (rows arriving, cards dealt in) have ended.
	await page.waitForFunction(() =>
		document
			.getAnimations()
			.every(
				(a) =>
					a.playState !== 'running' ||
					a.effect?.getTiming().iterations === Number.POSITIVE_INFINITY,
			),
	)
	let png = await page.screenshot()
	if (png.length > MAX_BYTES) {
		// PNG keeps the flat colours and text sharp; a palette makes it small.
		png = await sharp(png).png({ palette: true, effort: 10 }).toBuffer()
	}
	expect(png.length, `${file} in bytes`).toBeLessThanOrEqual(MAX_BYTES)
	writeFileSync(`public/install-screenshots/${file}`, png)
}

test('Discovery', async ({ page }) => {
	await openAsReturningFan(page, '/discovery', {
		'ArtistService/ListTop': { artists: data.discoveryArtists },
	})
	// The bubbles are drawn on a canvas, so their names are read from the bubbles
	// the canvas component draws: those that have finished appearing.
	const field = () =>
		page.evaluate(() => {
			interface Bubble {
				artist: { name: string }
				isSpawning: boolean
				isFadingOut: boolean
			}
			const host = document.querySelector('artist-bubbles') as unknown as {
				$au?: Record<
					string,
					{
						viewModel: {
							physics: { getBubbles(): Bubble[] }
							layout: { displayCount: number }
						}
					}
				>
			} | null
			const vm = host?.$au?.['au:resource:custom-element']?.viewModel
			const drawn = (vm?.physics.getBubbles() ?? [])
				.filter((b) => !b.isSpawning && !b.isFadingOut && b.artist.name)
				.map((b) => b.artist.name)
			return { drawn, shown: vm?.layout.displayCount ?? 0 }
		})
	// The leading members the field's size holds are on screen, as a first
	// visit shows them.
	await expect
		.poll(async () => {
			const { drawn, shown } = await field()
			return (
				drawn.length > 0 &&
				drawn.sort().join() === fieldNames.slice(0, shown).sort().join()
			)
		})
		.toBe(true)
	expect(fieldNames).not.toContain('Liverty Music Band')
	const { drawn } = await field()
	await shoot(page, '1-discovery.png', drawn, new Set(fieldNames))
})

test('Timetable', async ({ page }) => {
	await openAsReturningFan(page, '/timetable', {
		'FollowService/List': {
			artists: data.artists.map((artist) => ({
				artist,
				hype: 'HYPE_TYPE_AWAY',
			})),
		},
		'ConcertService/ListFollowed': { ...data.shows, groups: upcoming },
		'NotificationService/List': { notifications: newConcertNotifications() },
	})
	const cards = page.locator('[data-live-card]')
	await cards.first().waitFor({ timeout: 30_000 })
	await shoot(
		page,
		'2-timetable.png',
		(await cards.locator('.artist-name').allInnerTexts()).map((n) => n.trim()),
	)
})

test('Notifications', async ({ page }) => {
	await openAsReturningFan(page, '/notifications', {
		'NotificationService/List': { notifications: newConcertNotifications() },
	})
	const titles = page.locator('.notifications-item-title')
	await titles.first().waitFor({ timeout: 30_000 })
	await shoot(page, '3-notifications.png', await titles.allInnerTexts())
})

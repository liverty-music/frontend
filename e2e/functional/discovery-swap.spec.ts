import { concertWire } from '../support/concert-wire'
import { fakeId } from '../support/fake-id'
import { FAN_EMAIL, FAN_SUB } from '../support/fan-auth'
import {
	type Box,
	box,
	centre,
	fab,
	intersects,
	openConcertsFilters,
	publishSnack,
	seedSignedInFan,
	settle,
} from '../support/fan-shell'
import { expect, type Page, test } from '../support/test'

/**
 * Discovery's swap tile beside the orb: where it sits against the bubble field
 * and the largest orb on a 375px phone, the switch to the Concerts view and
 * back, and how it behaves under an open snack bar and an open FAB arc.
 */

// The first page load compiles the app on the dev server; allow for it.
test.describe.configure({ timeout: 90_000 })
test.use({ viewport: { width: 375, height: 812 } })

const CAPABILITY = 'components/infrastructure/fan/web/route/discovery'

/** The fan's follows, so the field is seeded from them. */
const FOLLOWED = Array.from({ length: 10 }, (_, i) => ({
	id: fakeId(`followed-${i}`),
	name: `FOLLOWED ${i}`,
	mbid: '',
}))

const bubbleArtists = (prefix: string) => ({
	artists: Array.from({ length: 50 }, (_, i) => ({
		id: { value: fakeId(`${prefix}-${i}`) },
		name: { value: `${prefix.toUpperCase()} ${i}` },
		mbid: { value: '' },
	})),
})

function localDate(offset: number) {
	const d = new Date()
	d.setDate(d.getDate() + offset)
	return {
		value: { year: d.getFullYear(), month: d.getMonth() + 1, day: d.getDate() },
	}
}

const nearbyGroups = Array.from({ length: 5 }, (_, i) => ({
	date: localDate(i + 1),
	home: [
		{
			id: { value: fakeId(`home-${i}`) },
			performers: [
				{
					id: { value: fakeId(`band-${i}`) },
					name: { value: `BAND ${i}` },
					mbid: { value: '' },
				},
			],
			series: { id: { value: fakeId(`s-${i}`) }, title: { value: 'Live' } },
			localDate: localDate(i + 1),
			venue: { name: { value: 'Zepp Fukuoka' }, adminArea: { value: 'JP-40' } },
			sourceUrl: { value: 'https://example.com' },
		},
	],
	nearby: [],
	away: [],
}))

interface Seed {
	handed?: 'left' | 'right'
}

async function openDiscovery(
	page: Page,
	path = '/discovery',
	seed: Seed = {},
): Promise<void> {
	// A signed-in fan: the swap tile and the Concerts view are a signed-in
	// fan's (a guest gets the artist bubbles only).
	await page.addInitScript(
		({ handed, sub, email }) => {
			localStorage.setItem('onboardingComplete', 'true')
			localStorage.setItem('onboarding.celebrationShown', '1')
			localStorage.setItem('pwa.installed', 'true')
			localStorage.setItem('language', 'ja')
			if (handed) localStorage.setItem('fab.handed', handed)
			localStorage.setItem(
				'oidc.user:https://auth.dev.liverty-music.app:371355407710421859',
				JSON.stringify({
					id_token: 'fake-id-token',
					access_token: 'fake-access-token',
					token_type: 'Bearer',
					scope: 'openid profile email',
					profile: { sub, email },
					expires_at: 9999999999,
				}),
			)
		},
		{ handed: seed.handed, sub: FAN_SUB, email: FAN_EMAIL },
	)
	await page.route('**/liverty_music.rpc.**', (route) => {
		const url = route.request().url()
		const json = (body: unknown) =>
			route.fulfill({
				status: 200,
				contentType: 'application/json',
				body: JSON.stringify(body),
			})
		if (url.includes('UserService/Get'))
			return json({
				user: {
					id: { value: FAN_SUB },
					email: { value: FAN_EMAIL },
					preferredLanguage: 'ja',
					home: { countryCode: 'JP', level1: 'JP-40' },
				},
			})
		if (url.includes('FollowService/List'))
			return json({
				artists: FOLLOWED.map((a) => ({
					artist: { id: { value: a.id }, name: { value: a.name } },
					hype: 'HYPE_TYPE_HOME',
				})),
			})
		if (url.includes('ListTop')) return json(bubbleArtists('top'))
		if (url.includes('ListSimilar')) return json(bubbleArtists('similar'))
		if (url.includes('ListByLocation'))
			return json(concertWire({ groups: nearbyGroups }))
		return json({})
	})
	await page.goto(path)
	await page.locator('discovery-route').waitFor({ timeout: 60_000 })
}

/** A spacing token's length at this viewport, in px. */
function spacePx(page: Page, token: string): Promise<number> {
	return page.evaluate((token) => {
		const probe = document.createElement('div')
		probe.style.blockSize = `var(${token})`
		document.body.append(probe)
		const px = probe.getBoundingClientRect().height
		probe.remove()
		return px
	}, token)
}

/**
 * The orb's largest radius, once the canvas has measured the field at its
 * final size and the route has set it on the layout: 11 % of the field's
 * height, at least 24 px. The field is measured again when it changes size,
 * as it does once when the page header renders after the route on a cold
 * load, so wait for the value of the field as it now is.
 */
async function measuredOrbMax(page: Page): Promise<number> {
	const read = () =>
		page.evaluate(() => {
			const layout = document.querySelector<HTMLElement>('.discovery-layout')
			const area = document.querySelector('.bubble-area')
			const set = /--orb-max-r: ([\d.]+)px/.exec(
				layout?.getAttribute('style') ?? '',
			)
			return {
				set: set ? Number(set[1]) : null,
				expected: Math.max(
					24,
					0.11 * (area?.getBoundingClientRect().height ?? 0),
				),
			}
		})
	await expect
		.poll(
			async () => {
				const { set, expected } = await read()
				return set !== null && Math.abs(set - expected) < 0.5
			},
			{ timeout: 20_000, message: 'the field measured at its final size' },
		)
		.toBe(true)
	return (await read()).set ?? 0
}

/**
 * The swap tile stands one space-s step beside the largest orb, on the side
 * of the fan's hand.
 */
async function expectBesideOrb(page: Page, handed: 'right' | 'left') {
	const r = await measuredOrbMax(page)
	const gap = await spacePx(page, '--space-s')
	const area = await box(page.locator('.bubble-area'))
	const centre = area.x + area.width / 2
	const t = await tileBox(page)
	if (handed === 'right') expect(t.x).toBeCloseTo(centre + r + gap, 0)
	else expect(t.x + t.width).toBeCloseTo(centre - r - gap, 0)
	// Within the screen.
	expect(t.x).toBeGreaterThanOrEqual(0)
	expect(t.x + t.width).toBeLessThanOrEqual(area.x + area.width)
}

const tile = (page: Page) => page.getByTestId('discovery-swap')
const tileBox = (page: Page) => box(tile(page))

/** The bubbles and the orb as drawn on the canvas, in page coordinates. */
function drawn(page: Page) {
	return page.evaluate(() => {
		const el = document.querySelector('artist-bubbles') as HTMLElement & {
			$au: Record<string, { viewModel: unknown }>
		}
		const vm = el.$au['au:resource:custom-element'].viewModel as {
			physics: {
				getBubbles(): {
					body: { position: { x: number; y: number } }
					radius: number
					scale: number
				}[]
			}
			orbRenderer: { orbX: number; orbY: number; orbRadius: number }
			canvas: HTMLCanvasElement
		}
		const canvas = vm.canvas.getBoundingClientRect()
		return {
			bubbles: vm.physics.getBubbles().map((b) => ({
				x: canvas.x + b.body.position.x,
				y: canvas.y + b.body.position.y,
				r: b.radius * b.scale,
			})),
			orb: {
				x: canvas.x + vm.orbRenderer.orbX,
				y: canvas.y + vm.orbRenderer.orbY,
				r: vm.orbRenderer.orbRadius,
			},
		}
	})
}

/** Whether a circle reaches into a box. */
function circleHits(c: { x: number; y: number; r: number }, b: Box): boolean {
	const nx = Math.max(b.x, Math.min(c.x, b.x + b.width))
	const ny = Math.max(b.y, Math.min(c.y, b.y + b.height))
	return (c.x - nx) ** 2 + (c.y - ny) ** 2 < c.r ** 2
}

test.describe('Discovery swap tile', () => {
	test(`@spec ${CAPABILITY} "The tile never covers the bubble field"`, async ({
		page,
	}) => {
		// The physics field runs on animation frames; the fake clock steps them.
		await page.clock.install()
		await openDiscovery(page)
		await expect(tile(page)).toBeVisible()
		// Let the bubbles arrive and fall into place, and the orb grow.
		await expect
			.poll(async () => (await drawn(page)).bubbles.length, { timeout: 20_000 })
			.toBeGreaterThan(20)
		// The orb grows one stage per follow made in this visit; grow it to its
		// largest (follow 5, 11 % of the field's height) one stage at a time,
		// as follows would. The floor stays where it is.
		const maxR = await measuredOrbMax(page)
		for (let level = 1; level <= 5; level++) {
			await page.evaluate((level) => {
				const el = document.querySelector('artist-bubbles') as HTMLElement & {
					$au: Record<string, { viewModel: unknown }>
				}
				const vm = el.$au['au:resource:custom-element'].viewModel as {
					activationLevel: number
					applyLevel(level: number): void
				}
				vm.activationLevel = level
				vm.applyLevel(level)
			}, level)
			await page.clock.runFor(200)
		}
		await expect
			.poll(async () => (await drawn(page)).orb.r, { timeout: 10_000 })
			.toBeCloseTo(maxR, 0)
		const under = () =>
			page.evaluate(() => {
				const el = document.querySelector('artist-bubbles') as HTMLElement & {
					$au: Record<string, { viewModel: unknown }>
				}
				const vm = el.$au['au:resource:custom-element'].viewModel as {
					physics: {
						bottomWall: { bounds: { min: { y: number } } }
						getBubbles(): { body: { position: { y: number } } }[]
					}
				}
				const floor = vm.physics.bottomWall.bounds.min.y
				return vm.physics.getBubbles().filter((b) => b.body.position.y > floor)
					.length
			})
		// The physics field needs time to settle around the tile before it is sampled.
		await page.clock.runFor(2500)
		expect(await under()).toBe(0)

		await expectBesideOrb(page, 'right')
		const t = await tileBox(page)

		// Sample the moving field for a while: nothing is ever drawn under it.
		for (let i = 0; i < 10; i++) {
			const { bubbles, orb } = await drawn(page)
			expect(circleHits(orb, t)).toBe(false)
			expect(bubbles.filter((b) => circleHits(b, t))).toEqual([])
			// Sample the moving field at intervals.
			await page.clock.runFor(200)
		}

		// The bubble field is as tall as it is without the tile.
		const area = page.locator('.bubble-area')
		const withTile = (await box(area)).height
		await page.locator('discovery-swap-tile').evaluate((el) => {
			;(el as HTMLElement).style.display = 'none'
		})
		const without = (await box(area)).height
		expect(withTile).toBe(without)
	})

	test(`@spec ${CAPABILITY} "Switching to the Concerts view"`, async ({
		page,
	}) => {
		await openDiscovery(page)
		// Nothing is named at rest. The moment the browser takes the old frame,
		// the swap tile must be named on its own, so it is not part of the view
		// that turns and keeps its place while it does.
		await expect(page.locator('.swap-tile-slot')).toHaveCSS(
			'view-transition-name',
			'none',
		)
		await page.evaluate(() => {
			const names: { view: string; tile: string }[] = []
			const start = document.startViewTransition.bind(document)
			document.startViewTransition = (callback) => {
				const name = (selector: string) =>
					getComputedStyle(document.querySelector(selector) as Element)
						.viewTransitionName
				names.push({
					view: name('.discovery-layout'),
					tile: name('.swap-tile-slot'),
				})
				return start(callback)
			}
			;(window as unknown as { swapNames: typeof names }).swapNames = names
		})
		await tile(page).click()
		await expect
			.poll(() =>
				page.evaluate(
					() =>
						(
							window as unknown as {
								swapNames: { view: string; tile: string }[]
							}
						).swapNames,
				),
			)
			.toEqual([{ view: 'discovery-view', tile: 'discovery-swap-tile' }])

		const view = page.locator('discovery-concerts')
		await expect(view).toBeVisible()
		await expect(page).toHaveURL(/\/discovery\?view=concerts$/)
		await expect(view.locator('[data-live-card]').first()).toBeVisible({
			timeout: 15_000,
		})

		// @spec components/infrastructure/fan/web/route/discovery "Stage header under the page header"
		// No filter row between them, as on the timetable.
		const header = await box(page.locator('page-header header').first())
		const stage = await box(view.locator('.stage-header').first())
		expect(stage.y).toBeCloseTo(header.y + header.height, 0)

		// @spec components/infrastructure/fan/web/route/discovery "Filter item opens the filter sheet"
		const rows = await openConcertsFilters(page)
		await expect(rows.area).toContainText('福岡県')
		await expect(rows.period).toContainText('7日以内')
		await page.keyboard.press('Escape')
		await expect(rows.area).toBeHidden()
		await expect(tile(page)).toHaveAccessibleName('アーティスト')
		await expect(page.locator('.search-bar')).toBeHidden()

		// @spec components/infrastructure/fan/web/route/discovery "Switching back to the artist bubbles"
		await tile(page).click()
		await expect(view).toHaveCount(0)
		await expect(page).toHaveURL(/\/discovery$/)
		await expect(page.locator('.search-bar')).toBeVisible()
		// At rest: Reset in the bar's trailing slot.
		await expect(page.locator('.reset-button')).toBeVisible()
		await expect(tile(page)).toHaveAccessibleName('ライブ')
	})

	test(`@spec ${CAPABILITY} "Left-handed mode"`, async ({ page }) => {
		await openDiscovery(page, '/discovery', { handed: 'left' })
		// Mirrored about the orb's centre line.
		await expectBesideOrb(page, 'left')
	})

	// @spec components/infrastructure/fan/web/global/snack-bar "A floating control stays in place"
	test(`@spec ${CAPABILITY} "A snack bar is open"`, async ({ page }) => {
		await openDiscovery(page)
		await expect(tile(page)).toBeVisible()
		// Once the field is measured, the tile keeps its place.
		await measuredOrbMax(page)
		await settle(page, 'discovery-route')
		const before = await tileBox(page)

		await publishSnack(
			page,
			'BAND 1 の開催予定のライブが見つかりました！',
			4000,
		)
		const snack = page.locator('.snack-item:popover-open')
		await expect(snack).toBeVisible()
		await settle(page, 'snack-bar')

		// The snack sits one space-3xs step above the tile; the tile stays.
		const after = await tileBox(page)
		const s = await box(snack)
		expect(after.y).toBeCloseTo(before.y, 0)
		expect(after.x).toBeCloseTo(before.x, 0)
		expect(after.y - (s.y + s.height)).toBeCloseTo(
			await spacePx(page, '--space-3xs'),
			0,
		)
		expect(intersects(after, s)).toBe(false)

		// Still tappable under the open snack bar.
		await tile(page).click()
		await expect(page.locator('discovery-concerts')).toBeVisible()
	})

	test(`@spec components/infrastructure/fan/web/global/snack-bar "A banner and a floating control are both visible"`, async ({
		page,
	}) => {
		await seedSignedInFan(page, { installBanner: true })
		await page.goto('/discovery')
		const banner = page.locator('pwa-install-banner .bottom-banner')
		await expect(banner).toBeVisible({ timeout: 60_000 })
		await expect(tile(page)).toBeVisible()
		await settle(page, 'discovery-route')
		const before = await tileBox(page)

		await publishSnack(page, 'BAND 1をフォローしました', 4000)
		const snack = page.locator('.snack-item:popover-open')
		await expect(snack).toBeVisible()
		await settle(page, 'snack-bar')

		const after = await tileBox(page)
		const s = await box(snack)
		expect(after.y).toBeCloseTo(before.y, 0)
		expect(after.y - (s.y + s.height)).toBeCloseTo(
			await spacePx(page, '--space-3xs'),
			0,
		)
		expect(intersects(after, s)).toBe(false)
		expect(intersects(await box(banner), s)).toBe(false)
	})

	test(`@spec ${CAPABILITY} "The action menu is open"`, async ({ page }) => {
		await openDiscovery(page)
		await fab(page).click()
		await expect(fab(page)).toHaveAttribute('aria-expanded', 'true')
		await settle(page, 'action-menu')

		const c = centre(await tileBox(page))
		await page.mouse.click(c.x, c.y)

		await expect(fab(page)).toHaveAttribute('aria-expanded', 'false')
		await expect(page.locator('discovery-concerts')).toHaveCount(0)
		await expect(page).toHaveURL(/\/discovery$/)
	})

	test(`@spec ${CAPABILITY} "Closing the detail sheet returns to the list"`, async ({
		page,
	}) => {
		await openDiscovery(page, '/discovery?view=concerts')
		const view = page.locator('discovery-concerts')
		const cards = view.locator('[data-live-card]')
		await expect(cards.first()).toBeVisible({ timeout: 15_000 })
		const scroll = view.locator('.concert-scroll')
		// Instant: the list scrolls smoothly, and the place is read at once.
		await scroll.evaluate((s) => {
			s.scrollTo({ top: 40, behavior: 'instant' })
		})
		const scrolled = await scroll.evaluate((s) => s.scrollTop)

		// Let the card finish dealing in: while it is still moving,
		// Playwright scrolls the card into view before the click, which would
		// move the list this test checks.
		await cards.first().evaluate((card) =>
			Promise.all(
				card
					.closest('concert-card')
					?.getAnimations()
					.map((a) => a.finished) ?? [],
			),
		)
		await cards.first().click()
		const sheet = page.locator(
			'concert-sheet dialog[open], concert-sheet :popover-open',
		)
		await expect(sheet.first()).toBeVisible()
		await expect(page).toHaveURL(/\/discovery\?view=concerts&concert=/)

		await page.keyboard.press('Escape')
		await expect(sheet).toHaveCount(0)
		await expect(page).toHaveURL(/\/discovery\?view=concerts$/)
		await expect(view).toBeVisible()
		expect(await scroll.evaluate((s) => s.scrollTop)).toBe(scrolled)
		const rows = await openConcertsFilters(page)
		await expect(rows.area).toContainText('福岡県')
		await expect(rows.period).toContainText('7日以内')
	})

	test(`@spec ${CAPABILITY} "Link to the Concerts view"`, async ({ page }) => {
		await openDiscovery(page, '/discovery?view=concerts')
		await expect(page.locator('discovery-concerts')).toBeVisible()
		await expect(tile(page)).toHaveAccessibleName('アーティスト')
	})
})

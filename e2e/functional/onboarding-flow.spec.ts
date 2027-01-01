import { concertWire } from '../support/concert-wire'
import { expect, type Page, test } from '../support/test'
import { upcomingDate, welcomePreviewBody } from '../support/welcome-preview'
import { leaveOpening } from '../support/welcome-screens'

/**
 * E2E tests for the single-flag onboarding model.
 *
 * Onboarding is now ONE persisted boolean (`onboardingComplete`). There is no
 * step machine, no per-screen `onboardingStep` value, no forced ordinal
 * redirects, no blocking overlays, and no consent screen in the flow.
 *
 * Behavioral model these tests assert:
 * - Which screen the user sees is determined by the route they navigate to,
 *   NOT by an onboarding step value. The auth hook is a soft gate (auth-only),
 *   so every application route is reachable at any time.
 * - "Still onboarding" = `onboardingComplete` absent/false. "Completed" =
 *   `onboardingComplete === 'true'`.
 * - The only coach mark is the Welcome demo's own: 5 s after the demo timetable
 *   becomes interactive it highlights the first concert card, and a tap on that
 *   card through the spotlight does what a direct tap does (opens the sheet).
 * - My Artists hype change is fully decoupled from onboarding: every tap
 *   applies/persists with no dialog, no step advance, no revert.
 */

// ---------------------------------------------------------------------------
// localStorage seeding helpers (single-flag model)
// ---------------------------------------------------------------------------

/** Seed: still onboarding (new-user default — flag absent → isOnboarding). */
function seedOnboarding(): void {
	localStorage.setItem('onboardingComplete', 'false')
}

/** Seed: onboarding completed. */
function seedCompleted(): void {
	localStorage.setItem('onboardingComplete', 'true')
}

// ---------------------------------------------------------------------------
// RPC mocks
// ---------------------------------------------------------------------------

/**
 * Mock Connect-RPC with concert data.
 * - ConcertService/List: returns 1 concert per artist (drives
 *   artistsWithConcertsCount on Discovery)
 * - ListByArtists: returns concerts in the away lane
 * - FollowService/List: returns 3 followed artists
 */
async function mockRpcRoutes(page: Page): Promise<void> {
	await page.route('**/liverty_music.rpc.**', (route) => {
		const url = route.request().url()

		if (url.includes('ListByArtists')) {
			return route.fulfill({
				status: 200,
				contentType: 'application/json',
				body: welcomePreviewBody(),
			})
		}

		if (url.includes('ConcertService/ListFollowed')) {
			return route.fulfill({
				status: 200,
				contentType: 'application/json',
				body: JSON.stringify(
					concertWire({
						groups: [
							{
								date: { value: upcomingDate(0) },
								away: [
									{
										id: { value: '00000000-0000-4000-8000-c10000000001' },
										performers: [
											{
												id: { value: '00000000-0000-4000-8000-a10000000001' },
												name: { value: 'Test Artist' },
												mbid: { value: '' },
											},
										],
										series: {
											id: { value: '00000000-0000-4000-8000-5e0000000001' },
											title: { value: 'Test Concert' },
										},
										localDate: { value: upcomingDate(0) },
									},
								],
							},
						],
					}),
				),
			})
		}

		// ConcertService/List — returns 1 concert per artist.
		// Makes concertService.artistsWithConcertsCount >= 3, which (while
		// onboarding) fills the Discovery header progress to ready.
		if (url.includes('ConcertService/List')) {
			return route.fulfill({
				status: 200,
				contentType: 'application/json',
				body: JSON.stringify(
					concertWire({
						concerts: [
							{
								id: { value: '00000000-0000-4000-8000-c10000000001' },
								performers: [
									{
										id: { value: '00000000-0000-4000-8000-a10000000001' },
										name: { value: 'Test Artist' },
										mbid: { value: '' },
									},
								],
								series: {
									id: { value: '00000000-0000-4000-8000-5e0000000001' },
									title: { value: 'Test Concert' },
								},
								localDate: { value: upcomingDate(0) },
							},
						],
					}),
				),
			})
		}

		if (url.includes('FollowService/List')) {
			return route.fulfill({
				status: 200,
				contentType: 'application/json',
				body: JSON.stringify({
					artists: [
						{
							id: { value: '00000000-0000-4000-8000-a10000000001' },
							name: { value: 'Artist 1' },
							hype: 'watch',
						},
						{
							id: { value: '00000000-0000-4000-8000-a10000000002' },
							name: { value: 'Artist 2' },
							hype: 'watch',
						},
						{
							id: { value: '00000000-0000-4000-8000-a10000000003' },
							name: { value: 'Artist 3' },
							hype: 'watch',
						},
					],
				}),
			})
		}

		return route.fulfill({
			status: 200,
			contentType: 'application/json',
			body: JSON.stringify({}),
		})
	})
}

// ---------------------------------------------------------------------------
// Test suite: individual screen / scenario tests
// ---------------------------------------------------------------------------

test.describe('Onboarding flow (single-flag model)', () => {
	test.use({ viewport: { width: 412, height: 915 } })

	test.beforeEach(async ({ page }) => {
		await page.addInitScript(() => {
			localStorage.removeItem('onboardingComplete')
			localStorage.removeItem('onboarding.celebrationShown')
			localStorage.removeItem('guest.home')
			localStorage.removeItem('guest.followedArtists')
		})
		await mockRpcRoutes(page)
	})

	// -------------------------------------------------------------------------
	// Welcome page (entry)
	// -------------------------------------------------------------------------

	// Advance the guided demo (notification → interactive timetable) by tapping
	// the mock push notification. Motion is enabled by default in CI, so the
	// notification phase renders before the timetable. `reveal` brings the demo
	// into view; from then on the demo leaves the notification by itself after 5 s,
	// so the page's clock stands still until the notification is tapped, but for
	// the 2 s the page needs to glide to the demo.
	async function advanceDemoToTimetable(
		page: import('@playwright/test').Page,
		reveal: () => Promise<void> = () =>
			page.locator('[data-testid="welcome-demo"]').scrollIntoViewIfNeeded(),
	): Promise<void> {
		const notification = page.locator('.welcome-notification-trigger')
		await expect(notification).toBeAttached({ timeout: 10_000 })
		await page.clock.install()
		await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000))
		await reveal()
		await page.clock.runFor(2000)
		await expect(notification).toBeVisible({ timeout: 10_000 })
		await notification.click()
		await page.clock.resume()
		await expect(page.locator('[data-testid="welcome-timetable"]')).toBeVisible(
			{
				timeout: 6000,
			},
		)
	}

	test('Welcome hero shows the scroll affordance; the guided demo opens on the notification', async ({
		page,
	}) => {
		await page.goto('/')

		// Screen 1 shows the scroll-affordance (message-first), not a commit CTA.
		await expect(page.getByTestId('welcome-see-preview')).toBeVisible({
			timeout: 10_000,
		})
		await expect(
			page
				.locator('.welcome-hero button')
				.filter({ hasText: /pick your artists/i }),
		).toHaveCount(0)

		// The guided demo is attached below the hero and opens on the notification.
		await expect(page.locator('[data-testid="welcome-demo"]')).toBeAttached({
			timeout: 10_000,
		})
		await expect(
			page.locator('[data-testid="welcome-demo-notification"]'),
		).toBeAttached()
	})

	test('Scroll affordance reveals the demo; advancing exposes Pick your artists → Discovery', async ({
		page,
	}) => {
		await page.goto('/')
		await leaveOpening(page)

		// Tap the scroll affordance to reveal the guided demo below the hero.
		await advanceDemoToTimetable(page, () =>
			page.getByTestId('welcome-see-preview').click(),
		)

		// The timetable's primary CTA is visible and navigates to Discovery.
		const getStarted = page
			.locator('[data-testid="welcome-timetable"] button')
			.filter({ hasText: /pick your artists/i })
		await expect(getStarted).toBeVisible({ timeout: 5000 })
		await getStarted.click()
		await expect(page).toHaveURL(/discovery/, { timeout: 10_000 })
	})

	test(`@spec components/infrastructure/fan/web/global/page-header "A screen attaches under the chrome it shows"`, async ({
		page,
	}) => {
		// Every size the bubble field is laid out at. Welcome shows no header
		// or navigation bar; Discovery must not be laid out before they are
		// there and then squeezed, which jams the bubbles at the new floor.
		await page.addInitScript(() => {
			const heights: number[] = []
			Object.assign(window, { fieldHeights: heights })
			document.addEventListener(
				'field-measured',
				(e) => {
					heights.push(
						Math.round((e.target as Element).getBoundingClientRect().height),
					)
				},
				true,
			)
		})
		await page.goto('/')
		await leaveOpening(page)
		await advanceDemoToTimetable(page, () =>
			page.getByTestId('welcome-see-preview').click(),
		)
		await page
			.getByTestId('welcome-timetable')
			.getByTestId('welcome-get-started')
			.click()
		await expect(page).toHaveURL(/discovery/, { timeout: 10_000 })
		await expect(page.locator('bottom-nav-bar')).toBeVisible()
		await expect(page.locator('page-header')).toBeVisible()
		await expect
			.poll(() =>
				page.evaluate(
					() =>
						(window as unknown as { fieldHeights: number[] }).fieldHeights
							.length,
				),
			)
			.toBeGreaterThan(0)
		const heights = await page.evaluate(
			() => (window as unknown as { fieldHeights: number[] }).fieldHeights,
		)
		const field = await page
			.locator('artist-bubbles')
			.evaluate((el) => Math.round(el.getBoundingClientRect().height))
		expect(new Set(heights)).toEqual(new Set([field]))
	})

	test('Completed: welcome still exposes the primary CTA in the guided demo', async ({
		page,
	}) => {
		await page.addInitScript(seedCompleted)
		await page.goto('/')

		await advanceDemoToTimetable(page)

		await expect(
			page
				.locator('[data-testid="welcome-timetable"] button')
				.filter({ hasText: /pick your artists/i }),
		).toBeAttached({ timeout: 5000 })
	})

	test('@spec components/infrastructure/fan/web/route/welcome "Returning guest opens the app"', async ({
		page,
	}) => {
		const follows = JSON.stringify([
			{
				artist: {
					id: '00000000-0000-4000-8000-a10000000001',
					name: 'Artist 1',
					mbid: '',
				},
				hype: 'watch',
			},
		])
		await page.addInitScript((entries) => {
			if (sessionStorage.getItem('__seeded')) return
			sessionStorage.setItem('__seeded', '1')
			localStorage.setItem('onboardingComplete', 'true')
			localStorage.setItem('guest.followedArtists', entries)
		}, follows)
		await page.goto('/')

		// Not sent on to the Timetable: the welcome page is shown at /welcome.
		await expect(page).toHaveURL(/\/welcome$/)
		await expect(page.getByTestId('welcome-see-preview')).toBeVisible({
			timeout: 10_000,
		})
		// The guest's data is kept.
		expect(
			await page.evaluate(() => ({
				done: localStorage.getItem('onboardingComplete'),
				follows: localStorage.getItem('guest.followedArtists'),
			})),
		).toEqual({ done: 'true', follows })
	})

	test('The guided demo sits at or below the fold on initial load', async ({
		page,
	}) => {
		await page.goto('/')

		// Hero is full-viewport (100svh); the demo section's top sits at or beyond
		// the fold — the explicit `↓` scroll CTA carries the "more below" affordance.
		const demo = page.locator('[data-testid="welcome-demo"]')
		await expect(demo).toBeAttached({ timeout: 10_000 })

		const viewport = page.viewportSize()
		const box = await demo.boundingBox()
		expect(box).not.toBeNull()
		if (box && viewport) {
			expect(box.y).toBeGreaterThanOrEqual(viewport.height)
		}
	})

	// @spec components/infrastructure/fan/web/route/welcome "Timetable shown as a composed frame"
	test('Timetable preview renders when concert data is available', async ({
		page,
	}) => {
		// mockRpcRoutes (via beforeEach) returns concerts, so the guided demo renders;
		// the timetable preview lives in the demo's interactive second phase.
		await page.goto('/')

		// The demo says where the timetable comes from before showing it:
		// following artists is enough, and a new concert arrives as a notification.
		await advanceDemoToTimetable(page, async () => {
			await page
				.locator('[data-testid="welcome-demo"]')
				.scrollIntoViewIfNeeded()
			await expect(page.locator('.welcome-demo-lead')).toBeVisible({
				timeout: 10_000,
			})
		})

		// The preview is present and renders at least one event card.
		const preview = page.locator('[data-testid="welcome-preview"]')
		await expect(preview).toBeAttached({ timeout: 10_000 })
		const cards = preview.locator('concert-card')
		await expect(cards.first()).toBeVisible({ timeout: 15_000 })

		// It is captioned as the visitor's own timetable, and shown whole: the
		// preview is not cropped sideways and lies inside the viewport's width.
		await expect(
			page.locator(
				'[data-testid="welcome-timetable"] .welcome-section-tagline',
			),
		).toBeVisible()
		const frame = await preview.evaluate((el) => ({
			cropped: el.scrollWidth > el.clientWidth + 1,
			left: el.getBoundingClientRect().left,
			right: el.getBoundingClientRect().right,
			viewport: window.innerWidth,
		}))
		expect(frame.cropped).toBe(false)
		expect(frame.left).toBeGreaterThanOrEqual(0)
		expect(frame.right).toBeLessThanOrEqual(frame.viewport)
	})

	// @spec components/infrastructure/fan/web/route/welcome "Target tap performs the target's own action"
	// @spec components/infrastructure/fan/web/route/welcome "Guidance to open a concert"
	test('Welcome guide: tapping the lit card opens its detail sheet and closes the guide', async ({
		page,
	}) => {
		test.setTimeout(45_000)
		await page.goto('/')
		await advanceDemoToTimetable(page)

		// 5 s after the timetable is interactive, the spotlight lands on the
		// first concert card.
		const firstCard = page
			.locator('[data-testid="welcome-timetable"] [data-live-card]')
			.first()
		await expect(firstCard).toBeVisible({ timeout: 15_000 })
		const spot = page.locator('coach-mark .tutorial-spot')
		await expect(spot).toBeVisible({ timeout: 10_000 })
		await expect(firstCard).toHaveCSS('anchor-name', '--coach-target')
		const sheet = page.locator('concert-sheet bottom-sheet')
		await expect(sheet).not.toBeVisible()

		// The dim layer takes no tap: a real tap lands on the card itself…
		await firstCard.scrollIntoViewIfNeeded()
		await firstCard.click()

		// …whose detail sheet opens, and the guide has closed.
		await expect(sheet).toBeVisible({ timeout: 5000 })
		await expect(page.locator('coach-mark tutorial-rig')).toHaveCount(0)
	})

	// @spec components/infrastructure/fan/web/route/welcome "Too few artists with concerts"
	// @spec components/infrastructure/fan/web/route/welcome "Timetable absent without preview data"
	test('Timetable preview is hidden when no concert data; hero CTAs fall back inline', async ({
		page,
	}) => {
		// Override the default mock to return empty concerts for all ConcertService/List calls.
		await page.route('**/liverty_music.rpc.**', (route) => {
			return route.fulfill({
				status: 200,
				contentType: 'application/json',
				body: JSON.stringify({}),
			})
		})

		await page.goto('/')

		// In the fallback state, [Pick your artists] renders inline on Screen 1 and is
		// visible in the initial viewport.
		await expect(
			page
				.locator('button')
				.filter({ hasText: /pick your artists/i })
				.first(),
		).toBeVisible({ timeout: 5000 })

		// Preview section is absent (if.bind="dateGroups.length > 0")
		await expect(
			page.locator('[data-testid="welcome-preview"]'),
		).not.toBeAttached()

		// Scroll-affordance button is also absent when there's no Screen 2 to scroll to
		await expect(page.getByTestId('welcome-see-preview')).not.toBeAttached()
	})

	// -------------------------------------------------------------------------
	// Discovery (soft gate — reachable any time)
	// -------------------------------------------------------------------------

	test('Discovery is reachable directly while onboarding (no forced redirect)', async ({
		page,
	}) => {
		await page.addInitScript(seedOnboarding)
		await page.goto('/discovery')

		// Soft gate: the discovery layout renders; the auth hook does not redirect.
		await expect(page.locator('.discovery-layout')).toBeVisible({
			timeout: 10_000,
		})
		await expect(page).toHaveURL(/discovery/)
	})

	test('No popover-guide snack on discovery page entry', async ({ page }) => {
		await page.addInitScript(seedOnboarding)
		await page.goto('/discovery')
		await expect(page.locator('.discovery-layout')).toBeVisible({
			timeout: 10_000,
		})

		// eslint-disable-next-line playwright/no-networkidle -- an absence check; the snack would follow a data load, so every load must finish first
		await page.waitForLoadState('networkidle')
		await expect(page.locator('.snack-item')).toHaveCount(0)
	})

	test('Reload with pre-seeded follows preserves followed count', async ({
		page,
	}) => {
		await page.addInitScript(() => {
			localStorage.setItem('onboardingComplete', 'false')
			localStorage.setItem(
				'guest.followedArtists',
				JSON.stringify([
					{
						artist: {
							id: '00000000-0000-4000-8000-a10000000001',
							name: 'Artist 1',
						},
						home: null,
					},
					{
						artist: {
							id: '00000000-0000-4000-8000-a10000000002',
							name: 'Artist 2',
						},
						home: null,
					},
					{
						artist: {
							id: '00000000-0000-4000-8000-a10000000003',
							name: 'Artist 3',
						},
						home: null,
					},
				]),
			)
		})
		await page.goto('/discovery')
		await expect(page.locator('.discovery-layout')).toBeVisible({
			timeout: 10_000,
		})

		// SR status includes followed count
		const srOutput = page.locator('output.visually-hidden[role="status"]')
		await expect(srOutput).toContainText(/3/, { timeout: 10_000 })
	})

	// -------------------------------------------------------------------------
	// Timetable (reachable any time; non-blocking overlays)
	// -------------------------------------------------------------------------

	test('Timetable is reachable directly while onboarding (no forced redirect)', async ({
		page,
	}) => {
		await page.addInitScript(() => {
			localStorage.setItem('onboardingComplete', 'false')
			localStorage.setItem('guest.home', 'JP-13')
			localStorage.setItem(
				'guest.followedArtists',
				JSON.stringify([
					{
						artist: {
							id: '00000000-0000-4000-8000-a10000000001',
							name: 'Artist 1',
						},
						home: null,
					},
					{
						artist: {
							id: '00000000-0000-4000-8000-a10000000002',
							name: 'Artist 2',
						},
						home: null,
					},
					{
						artist: {
							id: '00000000-0000-4000-8000-a10000000003',
							name: 'Artist 3',
						},
						home: null,
					},
				]),
			)
		})
		await page.goto('/timetable')

		await expect(page).toHaveURL(/timetable/)
		await expect(page.locator('au-viewport')).toBeVisible({ timeout: 10_000 })
	})

	// @spec stories/complete-onboarding "No latch for a zero-follow timetable arrival"
	test('Guest with zero follows sees the timetable empty-state CTA (no redirect)', async ({
		page,
	}) => {
		await page.addInitScript(() => {
			localStorage.setItem('onboardingComplete', 'false')
			localStorage.setItem('guest.home', 'JP-13')
			// No guest.followedArtists → followedCount === 0 → showGuestEmptyState
		})
		await page.goto('/timetable')

		// Soft gate: stays on the timetable and surfaces the in-page empty-state
		// CTA toward discovery instead of a guard redirect. The CTA placeholder is
		// gated on `!isLoading` settling, so allow the initial load to complete.
		await expect(page).toHaveURL(/timetable/)
		await expect(page.locator('state-placeholder').first()).toBeVisible({
			timeout: 15_000,
		})
		// The guest stays in onboarding: Discovery's header progress still applies,
		// and Discovery's help does not open on its own.
		expect(
			await page.evaluate(() => localStorage.getItem('onboardingComplete')),
		).toBe('false')
		await page.getByTestId('discover-link').click()
		await expect(page.locator('onboarding-progress')).toBeVisible({
			timeout: 30_000,
		})
		await expect(page.locator('page-help .sheet-body')).toBeHidden()
	})

	// @spec stories/complete-onboarding "A link to the timetable below 100%"
	test('A link to the timetable with no followed artist opens the timetable and its way to Discovery', async ({
		page,
	}) => {
		// In onboarding, no follow and no home area: what a shared link or a
		// notification opens before the fan has done anything.
		await page.addInitScript(() => {
			localStorage.setItem('onboardingComplete', 'false')
			localStorage.setItem('onboarding.helpSeen:timetable', '1')
		})
		await page.goto('/timetable')

		// The home-area prompt asks first; the empty state waits for it.
		const area = page.getByRole('button', { name: 'Tokyo' }).first()
		await expect(area).toBeVisible({ timeout: 30_000 })
		await expect(page).toHaveURL(/\/timetable$/)
		const emptyTitle = page.getByText('Your timetable is warming up…')
		await expect(emptyTitle).toHaveCount(0)

		await area.click()

		await expect(emptyTitle).toBeVisible({ timeout: 15_000 })
		await expect(
			page.getByText('Follow your favourites and their shows gather here'),
		).toBeVisible()
		await expect(page).toHaveURL(/\/timetable$/)

		await page.getByRole('link', { name: 'Find Artists' }).click()
		await expect(page).toHaveURL(/\/discovery$/)
	})

	// @spec stories/complete-onboarding "Completion latches after choosing the home area on arrival"
	test('Guest choosing the home area on arrival sees the celebration with the counts and completes onboarding', async ({
		page,
	}) => {
		// Three follows (preview artists, which the ListByArtists mock returns
		// concerts for) and no home area: the Timetable asks for one first.
		await page.addInitScript(() => {
			localStorage.setItem('onboarding.helpSeen:timetable', '1')
			localStorage.setItem(
				'guest.followedArtists',
				JSON.stringify(
					[
						'019c8655-7a05-71ef-82b4-a4ac2494e29f',
						'019c8655-7a05-721d-b0a8-4c11724d5c90',
						'019c8655-7a05-71e9-9af5-e1cd4fbfd367',
					].map((id, i) => ({
						artist: { id, name: `Artist ${i + 1}` },
						home: null,
					})),
				),
			)
		})
		await page.goto('/timetable')

		await page.getByRole('button', { name: 'Tokyo' }).first().click()

		// The timetable for Tokyo, not the one built before the choice (which
		// had no concert), decides the celebration.
		const overlay = page.locator('.celebration-overlay[data-state="active"]')
		await expect(overlay).toBeVisible({ timeout: 10_000 })
		await expect(overlay).toContainText(/Found [1-9]\d* shows by 3 artists/)
		await expect
			.poll(() =>
				page.evaluate(() => localStorage.getItem('onboardingComplete')),
			)
			.toBe('true')
	})

	// @spec components/infrastructure/fan/web/global/celebration-overlay "Celebration plays after the home-area prompt closes"
	test('The celebration opens only once the home-area prompt has closed', async ({
		page,
	}) => {
		await page.addInitScript(() => {
			localStorage.setItem('onboarding.helpSeen:timetable', '1')
			localStorage.setItem(
				'guest.followedArtists',
				JSON.stringify(
					[
						'019c8655-7a05-71ef-82b4-a4ac2494e29f',
						'019c8655-7a05-721d-b0a8-4c11724d5c90',
						'019c8655-7a05-71e9-9af5-e1cd4fbfd367',
					].map((id, i) => ({
						artist: { id, name: `Artist ${i + 1}` },
						home: null,
					})),
				),
			)
		})
		await page.goto('/timetable')
		const tokyo = page.getByRole('button', { name: 'Tokyo' }).first()
		await expect(tokyo).toBeVisible({ timeout: 30_000 })

		// Look at every frame from the choice on: the celebration must never be
		// active while the prompt is still on screen (it would play under it and
		// be over when the prompt is gone).
		await page.evaluate(() => {
			const seen = { sheetOpen: 0, overlayActive: 0, both: 0, frames: 0 }
			;(window as unknown as { __seen: typeof seen }).__seen = seen
			const tick = () => {
				const open =
					document.querySelector<HTMLDialogElement>('.home-area-prompt-dialog')
						?.open ?? false
				const active =
					document
						.querySelector('.celebration-overlay')
						?.getAttribute('data-state') === 'active'
				seen.frames++
				if (open) seen.sheetOpen++
				if (active) seen.overlayActive++
				if (open && active) seen.both++
				requestAnimationFrame(tick)
			}
			requestAnimationFrame(tick)
		})
		await tokyo.click()

		await expect(
			page.locator('.celebration-overlay[data-state="active"]'),
		).toBeVisible({ timeout: 10_000 })
		const seen = await page.evaluate(
			() =>
				(
					window as unknown as {
						__seen: { sheetOpen: number; overlayActive: number; both: number }
					}
				).__seen,
		)
		// The check can fail: the prompt was on screen for frames, and the
		// overlay for frames after, and no frame had both.
		expect(seen.sheetOpen).toBeGreaterThan(0)
		expect(seen.overlayActive).toBeGreaterThan(0)
		expect(seen.both).toBe(0)
	})

	test('Celebration does not replay after page reload', async ({ page }) => {
		await page.addInitScript(() => {
			localStorage.setItem('onboardingComplete', 'true')
			localStorage.setItem('onboarding.celebrationShown', '1')
			localStorage.setItem('guest.home', 'JP-13')
		})
		await page.goto('/timetable')

		// The overlay is in the DOM only while it shows. Waiting for the
		// timetable's content first keeps the check from passing before the
		// page has loaded.
		await expect(
			page
				.locator('timetable-route :is([data-live-card], state-placeholder)')
				.first(),
		).toBeVisible({ timeout: 10_000 })
		await expect(page.locator('.celebration-overlay')).toHaveCount(0)
	})

	test('Timetable is interactive after reload (no stuck overlay)', async ({
		page,
	}) => {
		await page.addInitScript(() => {
			localStorage.setItem('onboardingComplete', 'true')
			localStorage.setItem('onboarding.celebrationShown', '1')
			localStorage.setItem('guest.home', 'JP-13')
		})
		await page.goto('/timetable')

		await expect(page.locator('au-viewport')).toBeVisible({ timeout: 10_000 })
		// The overlay is in the DOM only while it shows. Waiting for the
		// timetable's content first keeps the check from passing before the
		// page has loaded.
		await expect(
			page
				.locator('timetable-route :is([data-live-card], state-placeholder)')
				.first(),
		).toBeVisible({ timeout: 10_000 })
		await expect(page.locator('.celebration-overlay')).toHaveCount(0)
	})

	// -------------------------------------------------------------------------
	// My Artists (hype fully decoupled from onboarding)
	// -------------------------------------------------------------------------

	test('My Artists page loads; hype change has no dialog and never touches onboarding', async ({
		page,
	}) => {
		await page.addInitScript(() => {
			localStorage.setItem('onboardingComplete', 'false')
			localStorage.setItem('guest.home', 'JP-13')
			// Suppress the my-artists help sheet's first-visit auto-open so it
			// doesn't sit over the hype table (this test is about hype, not help).
			localStorage.setItem('onboarding.helpSeen:my-artists', '1')
			localStorage.setItem(
				'guest.followedArtists',
				JSON.stringify([
					{
						artist: {
							id: '00000000-0000-4000-8000-a10000000001',
							name: 'Artist 1',
						},
						home: null,
					},
					{
						artist: {
							id: '00000000-0000-4000-8000-a10000000002',
							name: 'Artist 2',
						},
						home: null,
					},
					{
						artist: {
							id: '00000000-0000-4000-8000-a10000000003',
							name: 'Artist 3',
						},
						home: null,
					},
				]),
			)
		})
		await page.goto('/my-artists')
		await expect(page.locator('my-artists-route')).toBeVisible({
			timeout: 10_000,
		})

		// Hype dots are visible in the artist table
		await expect(page.locator('[data-artist-rows]')).toBeVisible({
			timeout: 5000,
		})

		// Trigger hype change by dispatching 'change' on the 'home' radio (index 1).
		// click({ force: true }) doesn't fire 'change' on visually-hidden inputs;
		// direct dispatchEvent is the reliable path for hidden form controls.
		const hypeRadios = page.locator('input[type="radio"][name^="hype-"]')
		await expect(hypeRadios.first()).toBeAttached({ timeout: 5000 })
		await page.evaluate(() => {
			const radio = document.querySelectorAll<HTMLInputElement>(
				'input[type="radio"][name^="hype-"]',
			)[1]
			if (!radio) throw new Error('hype radio not found')
			radio.dispatchEvent(new Event('change', { bubbles: true }))
		})

		// No hype-notification dialog (component was removed)
		await expect(page.locator('.hype-notification-dialog')).toHaveCount(0)

		// Hype change is fully decoupled from onboarding (#444): the flag must NOT
		// flip to completed as a side effect of a hype tap. It stays "still
		// onboarding" (false) — completion latches only on a meaningful timetable
		// arrival or sign-up, never here.
		await expect
			.poll(
				() => page.evaluate(() => localStorage.getItem('onboardingComplete')),
				{ timeout: 3000 },
			)
			.toBe('false')
	})
})

/**
 * End-to-end soft-gate roam: a guest freely moves
 *   Discovery → Timetable → My Artists
 * with NO step machine, NO forced redirects, NO blocking overlays, and NO
 * consent screen. Onboarding completion latches on the first MEANINGFUL
 * timetable arrival (region set + data loaded + followedCount >= 1).
 */
test.describe('Soft-gate roam (Discovery → Timetable → My Artists)', () => {
	test.use({ viewport: { width: 412, height: 915 } })

	test('guest roams across tabs and onboarding latches on meaningful timetable arrival', async ({
		page,
	}) => {
		test.setTimeout(90_000)

		await mockRpcRoutes(page)

		// Seed: still onboarding, 3 follows, home set (needed for ListByArtists
		// on timetable). celebrationShown suppresses the light celebration overlay
		// so it never intercepts nav-tab clicks (covered by timetable unit tests).
		await page.addInitScript(() => {
			localStorage.setItem('onboardingComplete', 'false')
			localStorage.setItem('onboarding.celebrationShown', '1')
			localStorage.setItem('guest.home', 'JP-13')
			// Suppress the discovery / my-artists help-sheet auto-open so it never
			// intercepts the nav-tab clicks this roam test performs (page-help is
			// covered by its own unit/visual tests).
			localStorage.setItem('onboarding.helpSeen:discovery', '1')
			localStorage.setItem('onboarding.helpSeen:timetable', '1')
			localStorage.setItem('onboarding.helpSeen:my-artists', '1')
			localStorage.setItem(
				'guest.followedArtists',
				JSON.stringify([
					{
						artist: {
							id: '00000000-0000-4000-8000-a10000000001',
							name: 'Artist 1',
						},
						home: null,
					},
					{
						artist: {
							id: '00000000-0000-4000-8000-a10000000002',
							name: 'Artist 2',
						},
						home: null,
					},
					{
						artist: {
							id: '00000000-0000-4000-8000-a10000000003',
							name: 'Artist 3',
						},
						home: null,
					},
				]),
			)
		})

		// -- DISCOVERY: reachable directly; the header progress becomes ready ----
		await page.goto('/discovery')
		await expect(page.locator('.discovery-layout')).toBeVisible({
			timeout: 30_000,
		})

		// The lookups for the 3 restored follows each find a concert, which
		// fills the header progress and turns it into the link to the Timetable.
		const ready = page.locator('onboarding-progress').getByRole('link')
		await expect(ready).toBeVisible({ timeout: 30_000 })
		// No spotlight on the bottom navigation.
		await expect(page.locator('coach-mark')).toHaveCount(0)

		// Still onboarding while on discovery (no latch here).
		expect(
			await page.evaluate(() => localStorage.getItem('onboardingComplete')),
		).toBe('false')

		// -- TIMETABLE: the ready row opens it; meaningful arrival latches --------
		await ready.click()
		await expect(page).toHaveURL(/timetable/, { timeout: 10_000 })
		await expect(page.locator('au-viewport')).toBeVisible({ timeout: 10_000 })

		// Completion latch (B1): region set + data loaded + followedCount >= 1 →
		// finish() flips onboardingComplete to 'true', which persists to storage.
		await expect
			.poll(
				() => page.evaluate(() => localStorage.getItem('onboardingComplete')),
				{ timeout: 10_000 },
			)
			.toBe('true')

		// -- MY ARTISTS: reachable via SPA nav; hype change has no dialog ----------
		await page.locator('[data-nav="my-artists"]').click()
		await expect(page).toHaveURL(/my-artists/, { timeout: 10_000 })

		await expect(page.locator('[data-artist-rows]')).toBeVisible({
			timeout: 10_000,
		})
		await expect(page.locator('.artist-row').first()).toBeVisible({
			timeout: 5000,
		})

		// Dispatch 'change' on the 'home' radio (index 1) for the first artist.
		// Hype editing is fully decoupled: it applies with no dialog and never
		// reverts the (already-latched) onboarding flag.
		const hypeRadios = page.locator('input[type="radio"][name^="hype-"]')
		await expect(hypeRadios.first()).toBeAttached({ timeout: 5000 })
		await page.evaluate(() => {
			const radio = document.querySelectorAll<HTMLInputElement>(
				'input[type="radio"][name^="hype-"]',
			)[1]
			if (!radio) throw new Error('hype radio not found')
			radio.dispatchEvent(new Event('change', { bubbles: true }))
		})

		// No dialog, and onboarding stays completed (one-way latch, idempotent).
		await expect(page.locator('.hype-notification-dialog')).toHaveCount(0)
		expect(
			await page.evaluate(() => localStorage.getItem('onboardingComplete')),
		).toBe('true')
	})
})

/** Boxes of the header and the rows under it, in px. */
async function headerLayout(page: Page) {
	return page.evaluate(() => {
		const box = (selector: string) => {
			const el = document.querySelector(selector)
			if (!el) throw new Error(`no ${selector}`)
			return el.getBoundingClientRect()
		}
		const lines = (selector: string) => {
			const el = document.querySelector<HTMLElement>(selector)
			if (!el) return null
			// One line: no taller than its line, and nothing cut off.
			const style = getComputedStyle(el)
			return {
				height: el.getBoundingClientRect().height,
				lineHeight: Number.parseFloat(style.lineHeight),
				cut: el.scrollWidth > el.clientWidth + 1,
			}
		}
		return {
			header: box('page-header header').height,
			searchBottom: box('.search-bar').bottom,
			bubblesTop: box('.bubble-area').top,
			title: lines('page-header h1'),
			progress: document.querySelector('onboarding-progress')
				? box('onboarding-progress').height
				: null,
		}
	})
}

test.describe('Onboarding progress in the page header', () => {
	test.use({ viewport: { width: 375, height: 667 } })

	const FIVE_FOLLOWS = JSON.stringify(
		[1, 2, 3, 4, 5].map((n) => ({
			artist: {
				id: `00000000-0000-4000-8000-b1000000000${n}`,
				name: `Artist ${n}`,
			},
			home: null,
		})),
	)

	test(`@spec components/infrastructure/fan/web/route/discovery "The progress takes no height from the bubble field"`, async ({
		page,
	}) => {
		await mockRpcRoutes(page)
		await page.addInitScript(() => {
			if (!sessionStorage.getItem('e2e.seeded')) {
				sessionStorage.setItem('e2e.seeded', '1')
				localStorage.setItem('onboardingComplete', 'false')
				localStorage.setItem('guest.home', 'JP-13')
				localStorage.setItem('onboarding.helpSeen:discovery', '1')
				localStorage.setItem('language', 'ja')
			}
		})

		// Onboarding: the progress sits in the header, before nothing (a
		// guest has no bell), and the field starts under the search bar.
		await page.goto('/discovery')
		const progress = page.locator('page-header onboarding-progress')
		await expect(progress.getByRole('progressbar')).toBeVisible({
			timeout: 30_000,
		})
		await expect(progress).toContainText('完成まで')
		const shown = await headerLayout(page)
		expect(shown.bubblesTop).toBeCloseTo(shown.searchBottom, 0)
		expect(shown.title?.cut).toBe(false)
		expect(shown.title?.height).toBeLessThanOrEqual(
			(shown.title?.lineHeight ?? 0) + 1,
		)
		expect(shown.progress).toBeLessThanOrEqual(32)

		// Ready: the button is shown in full on one line in the same header.
		await page.evaluate((follows) => {
			localStorage.setItem('guest.followedArtists', follows)
		}, FIVE_FOLLOWS)
		await page.reload()
		const ready = progress.getByRole('link')
		await expect(ready).toBeVisible({ timeout: 30_000 })
		await expect(ready).toContainText('完成しました！')
		// Its words on one line, inside the button and the screen.
		const readyBox = await ready.evaluate((el) => {
			const words = el.querySelector(':scope > span:not(.visually-hidden)')
			const link = el.getBoundingClientRect()
			const text = words?.getBoundingClientRect()
			return {
				// The layout box: its entrance scales it past 1 for a moment.
				height: (el as HTMLElement).offsetHeight,
				lines: words?.getClientRects().length,
				inside:
					!!text &&
					text.left >= link.left &&
					text.right <= link.right &&
					link.right <= window.innerWidth,
			}
		})
		expect(readyBox.lines).toBe(1)
		expect(readyBox.inside).toBe(true)
		expect(readyBox.height).toBeLessThanOrEqual(32)
		const withReady = await headerLayout(page)

		// Without the progress (onboarding complete), the header is as tall.
		await page.evaluate(() =>
			localStorage.setItem('onboardingComplete', 'true'),
		)
		await page.reload()
		await expect(page.locator('.discovery-layout')).toBeVisible({
			timeout: 30_000,
		})
		await expect(page.locator('onboarding-progress')).toHaveCount(0)
		const without = await headerLayout(page)
		expect(shown.header).toBe(without.header)
		expect(withReady.header).toBe(without.header)
		expect(without.bubblesTop).toBe(shown.bubblesTop)
	})

	test(`@spec components/infrastructure/fan/web/route/discovery "Button opens the Timetable"`, async ({
		page,
	}) => {
		await mockRpcRoutes(page)
		await page.addInitScript((follows) => {
			if (!sessionStorage.getItem('e2e.seeded')) {
				sessionStorage.setItem('e2e.seeded', '1')
				localStorage.setItem('onboardingComplete', 'false')
				localStorage.setItem('guest.home', 'JP-13')
				localStorage.setItem('onboarding.helpSeen:discovery', '1')
				localStorage.setItem('language', 'ja')
				localStorage.setItem('guest.followedArtists', follows)
			}
		}, FIVE_FOLLOWS)

		await page.goto('/discovery')
		const ready = page
			.locator('page-header onboarding-progress')
			.getByRole('link', { name: /完成しました！/ })
		await expect(ready).toBeVisible({ timeout: 30_000 })
		await ready.click()

		await expect(page).toHaveURL(/\/timetable$/)
		await expect(page.locator('timetable-route')).toBeVisible({
			timeout: 30_000,
		})
	})
})

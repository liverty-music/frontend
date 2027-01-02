import { expect, test } from '../support/test'

/** How long the sheet is watched for a close after it has settled. */
const ABSENCE_WINDOW_MS = 1500

/**
 * WebKit regression guard for the "flash then close" bottom-sheet defect.
 *
 * Root cause: the programmatic initial re-snap in the CSS `initial-snap`
 * animation produced a scroll-ratio trace [1, 0] that the old `scrollend` /
 * `pointerup` scroll-ratio heuristics misread as a user swipe-to-dismiss.
 * This caused the page-help sheet to open and immediately close on WebKit.
 *
 * Fix: the sheet is a non-modal `popover` whose dismiss is driven by an
 * `IntersectionObserver` on the sheet body, armed only after the body has
 * settled fully visible (the "just-opened" guard). The transient off-screen
 * ratio during the initial re-snap is ignored, so the sheet no longer
 * auto-closes.
 *
 * Projects:
 *  - webkit-repro:     real WebKit, iPhone 14 — RED before the fix, GREEN after
 *  - chromium-control: Chromium, iPhone 14  — GREEN before and after (control)
 *
 * This spec is excluded from the default `functional` (Desktop Chrome) project
 * to avoid running a redundant Chromium pass; the `chromium-control` project
 * serves that role on the same viewport.
 */
test('page-help sheet opens and stays open (not auto-dismissed)', async ({
	page,
}) => {
	// Mark the page help as already seen. On a first visit the sheet
	// auto-opens, which leaves the `?` trigger in a state this spec does not
	// exercise — the regression under test is the sheet closing itself after a
	// USER opens it. Seeding this makes the run deterministic and starts the
	// page with the sheet closed. (Key: `saveHelpSeen()` in
	// `src/adapter/storage/onboarding-storage.ts`.)
	// A home area is set too: My Artists asks a person without one in a sheet,
	// which would cover the FAB.
	await page.addInitScript(() => {
		localStorage.setItem('onboarding.helpSeen:my-artists', '1')
		localStorage.setItem('guest.home', 'JP-13')
	})

	await page.goto('/my-artists')

	// Open the page-help sheet from the FAB launcher. The help trigger used to
	// be a `?` button in the page-header; it now lives in the FAB menu
	// (`helpAction()` in `src/services/action-menu-service.ts`, registered by
	// `my-artists-route.ts`). The FAB renders for all route states (loading,
	// empty, populated), so no artist data is required.
	const fabToggle = page.locator('action-menu .action-menu-toggle')
	await expect(fabToggle).toBeVisible()
	await fabToggle.click()

	const helpBtn = page.locator('action-menu [data-action-id="help"]')
	await expect(helpBtn).toBeVisible()

	// Record every popover close and every scroll of the sheet from before it
	// opens, so nothing that happens while it settles is missed. (`toggle` does
	// not bubble, but it reaches a capturing listener on the window.) On the
	// buggy build the dismiss heuristics fire on the programmatic initial
	// re-snap and close the sheet before the user has interacted.
	await page.evaluate(() => {
		const w = window as unknown as {
			__sheet: { closes: number; scrolling: boolean }
		}
		w.__sheet = { closes: 0, scrolling: false }
		window.addEventListener(
			'toggle',
			(e) => {
				// Only the page-help sheet: the FAB's own panel closes when the help
				// action runs, and that is not a defect.
				const target = e.target as Element
				if (
					(e as ToggleEvent).newState === 'closed' &&
					target.closest('page-help')
				)
					w.__sheet.closes++
			},
			true,
		)
		window.addEventListener('scroll', () => (w.__sheet.scrolling = true), true)
		window.addEventListener(
			'scrollend',
			() => (w.__sheet.scrolling = false),
			true,
		)
	})
	await helpBtn.click()

	// Wait for the bottom-sheet popover to open. Scope every locator to
	// <page-help>: other components mount their own <bottom-sheet> (the home
	// area selector does), so a bare `.sheet-body` / `[popover]` selector matches more than one
	// element and resolves to whichever happens to come first in the DOM.
	const popover = page.locator('page-help bottom-sheet [popover]').first()
	await expect(popover).toBeVisible()

	// The sheet has risen into place: its body rests on the bottom of the window
	// and the scroll that put it there has sent its `scrollend`. Only then does
	// the initial re-snap that used to close it lie behind.
	const body = page.locator('page-help .sheet-body')
	await expect
		.poll(() =>
			body.evaluate((el) =>
				Math.abs(el.getBoundingClientRect().bottom - innerHeight),
			),
		)
		.toBeLessThan(1)
	await expect
		.poll(() =>
			page.evaluate(
				() =>
					(window as unknown as { __sheet: { scrolling: boolean } }).__sheet
						.scrolling,
			),
		)
		.toBe(false)

	// The late close of the buggy build comes from the observer's next rendering
	// step, which nothing orders after the settle signal: keep watching for a
	// bounded window (a wait that proves something does not happen).
	await page.evaluate(
		(ms) => new Promise((resolve) => setTimeout(resolve, ms)),
		ABSENCE_WINDOW_MS,
	)

	// It never closed, and it is open now.
	expect(
		await page.evaluate(
			() =>
				(window as unknown as { __sheet: { closes: number } }).__sheet.closes,
		),
		'the popover closed while it settled',
	).toBe(0)
	expect(await popover.evaluate((el) => el.matches(':popover-open'))).toBe(true)

	// Also verify that sheet CONTENT is visible, not merely the popover element.
	// If WebKit parks the scroll on the dismiss zone (ratio 0) after the
	// initial-snap, the sheet body would be off-screen while the popover is open.
	await expect(page.locator('page-help .sheet-body')).toBeVisible()
})

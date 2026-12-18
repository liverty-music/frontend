import { fakeId } from '../support/fake-id'
import {
	box,
	centre,
	fab,
	intersects,
	openShell,
	seedSignedInFan,
	settle,
} from '../support/fan-shell'
import { expect, type Page, test } from '../support/test'

/**
 * Where the install card stands beside the shell's other surfaces: the
 * post-signup dialog, and the Done bar of edit mode.
 */

test.describe.configure({ timeout: 90_000 })
test.use({ viewport: { width: 390, height: 844 } })

const CARD = 'components/infrastructure/fan/web/global/prompt-card'

const card = (page: Page) => page.locator('.prompt-card[data-kind="install"]')

/** `FollowService/List` for a fan who follows `count` artists. */
function follows(count: number) {
	return {
		'FollowService/List': {
			artists: Array.from({ length: count }, (_, i) => ({
				artist: {
					id: { value: fakeId(`places-artist-${i}`) },
					name: { value: `Artist ${i + 1}` },
				},
				hype: 'HYPE_TYPE_NEARBY',
			})),
		},
	}
}

test(`@spec ${CARD} "The post-signup dialog is open"`, async ({ page }) => {
	await seedSignedInFan(page, { installOffer: true }, follows(1))
	// The fan has just signed up.
	await page.addInitScript(() => {
		if (sessionStorage.getItem('__post_signup_seeded')) return
		sessionStorage.setItem('__post_signup_seeded', '1')
		localStorage.setItem('postSignup.shown', 'pending')
	})
	await openShell(page, '/timetable')
	await page
		.locator('.celebration-overlay[data-state="active"]')
		.click({ timeout: 30_000 })

	const dialog = page.locator('post-signup-dialog .post-signup-step')
	await expect(dialog).toBeVisible()
	await expect(card(page)).toHaveCount(0)

	// Each step's last button is 「あとで」; the dialog closes after the last.
	await expect(async () => {
		const later = page.locator('post-signup-dialog .post-signup-actions button')
		if ((await later.count()) > 0) await later.last().click({ timeout: 1_000 })
		await expect(dialog).toBeHidden({ timeout: 1_000 })
	}).toPass()

	await expect(card(page)).toBeVisible()
})

test(`@spec ${CARD} "Edit mode on My Artists"`, async ({ page }) => {
	await seedSignedInFan(page, { installOffer: true }, follows(30))
	await openShell(page, '/my-artists')
	await expect(card(page)).toBeVisible({ timeout: 30_000 })

	await fab(page).click()
	await page.locator('action-menu .fab-item[data-action-id="edit"]').click()
	const bar = page.locator('.edit-action-bar')
	const done = bar.getByRole('button')
	await expect(done).toBeVisible()
	await settle(page, 'body')

	const expectApart = async () => {
		expect(intersects(await box(card(page)), await box(bar))).toBe(false)
	}
	await expectApart()

	const scroller = page.locator('.artists-scroll')
	await scroller.evaluate((el) => {
		el.scrollTop = el.scrollHeight
	})
	await expect
		.poll(() =>
			scroller.evaluate(
				(el) => el.scrollHeight - el.clientHeight - el.scrollTop,
			),
		)
		.toBeLessThan(1)
	await expectApart()
	// The list ends above the bar, so nothing of it is under the button.
	const last = await box(page.locator('.artist-row').last())
	expect(last.y + last.height).toBeLessThanOrEqual((await box(bar)).y)

	const target = centre(await box(done))
	expect(
		await done.evaluate(
			(button, { x, y }) => button.contains(document.elementFromPoint(x, y)),
			target,
		),
	).toBe(true)
	await page.mouse.click(target.x, target.y)
	await expect(bar).toHaveCount(0)
})

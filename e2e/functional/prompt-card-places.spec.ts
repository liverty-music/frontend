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
 * Where the install card stands beside the Done bar of edit mode.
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

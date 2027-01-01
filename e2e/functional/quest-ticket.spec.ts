import { mockFanRpc } from '../support/fan-auth'
import { tapTab } from '../support/fan-shell'
import {
	openTicket,
	QUEST_ARTISTS,
	questDialog,
	reveal,
	seedQuestGuest,
	ticket,
	walkTickets,
} from '../support/quest'
import { expect, test } from '../support/test'

/**
 * The quest ticket in the real app (OpenSpec `global/quest-ticket`): what only
 * a browser's layout, hit testing and `<dialog>` show.
 */

test.describe.configure({ timeout: 90_000 })
test.use({ viewport: { width: 412, height: 915 }, locale: 'ja-JP' })

const SPEC = 'components/infrastructure/fan/web/global/quest-ticket'

// Fails when the seats fall 5 dates apart on dates of one concert each: such a
// date is 122 px tall and the list 736 px, so the 5 dates the spec names as the
// distance do not keep two tickets off one screen. The distance is the spec's
// to change.
test.fixme(`@spec ${SPEC} "One per screen"`, async ({ page }) => {
	await seedQuestGuest(page)
	await page.goto('/timetable')
	await reveal(page, 'sign-up')

	const walked = await walkTickets(page)

	expect(walked.kinds).toHaveLength(3)
	expect(walked.most).toBe(1)
})

test('a ticket that has not shown yet takes neither a press nor focus', async ({
	page,
}) => {
	await seedQuestGuest(page)
	await page.goto('/timetable')
	await reveal(page, 'sign-up')
	// The next ticket is at least five dates down: built, not yet seen.
	const waiting = ticket(page).and(page.locator('[data-state="wait"]')).first()
	await expect(waiting).toBeAttached()

	const taken = await waiting.evaluate((button) => {
		button.focus({ preventScroll: true })
		const focused = document.activeElement === button
		button.scrollIntoView({ block: 'center', behavior: 'instant' })
		// At once: it has not had its time to enter.
		const box = button.getBoundingClientRect()
		const hit = document.elementFromPoint(
			box.x + box.width / 2,
			box.y + box.height / 2,
		)
		return { focused, pressable: button.contains(hit) }
	})

	expect(taken).toEqual({ focused: false, pressable: false })
})

test("the opened ticket's button does nothing while the ticket is rising", async ({
	page,
}) => {
	await seedQuestGuest(page)
	await page.goto('/timetable')
	const small = await reveal(page, 'hype')

	await small.click()
	await expect(page.getByTestId('quest-go')).toBeFocused()
	await page.keyboard.press('Enter')

	await expect(questDialog(page)).toHaveAttribute('data-lit', 'true')
	await expect(page).toHaveURL(/\/timetable$/)
	// Once it has risen the press works.
	await page.keyboard.press('Enter')
	await expect(page).toHaveURL(/\/my-artists\?view=tier$/)
	await expect(page.locator('dialog.quest-dialog[open]')).toHaveCount(0)
})

test('Escape twice while the ticket is rising puts it back in its lane', async ({
	page,
}) => {
	await seedQuestGuest(page)
	await page.goto('/timetable')
	const small = await reveal(page, 'sign-up')

	await small.click()
	await expect(page.getByTestId('quest-go')).toBeFocused()
	await page.keyboard.press('Escape')
	await page.keyboard.press('Escape')

	await expect(page.locator('dialog.quest-dialog[open]')).toHaveCount(0)
	await expect(small).not.toHaveAttribute('data-lifted')
	await openTicket(page, 'sign-up')
})

test(`@spec ${SPEC} "Escape"`, async ({ page }) => {
	await seedQuestGuest(page)
	await page.goto('/timetable')
	const small = await reveal(page, 'sign-up')

	await small.focus()
	await page.keyboard.press('Enter')
	await expect(questDialog(page)).toHaveAttribute('data-lit', 'true')
	await expect(page.getByTestId('quest-go')).toBeFocused()
	await expect(page.getByRole('dialog', { name: /会員証を/ })).toBeVisible()
	await page.keyboard.press('Escape')

	await expect(page.locator('dialog.quest-dialog[open]')).toHaveCount(0)
	await expect(small).toBeFocused()
})

test('the empty state of the Timetable spans its lanes', async ({ page }) => {
	await seedQuestGuest(page, { dates: 0 })
	await mockFanRpc(page)
	await page.goto('/timetable')
	const placeholder = page.locator('timetable-grid state-placeholder')
	await expect(placeholder).toBeVisible({ timeout: 30_000 })

	const [box, list] = await Promise.all([
		placeholder.boundingBox(),
		page.getByTestId('concert-scroll').boundingBox(),
	])

	expect(box?.width).toBeCloseTo(list?.width ?? 0, 0)
})

test(`@spec ${SPEC} "Reduced motion"`, async ({ page }) => {
	await page.emulateMedia({ reducedMotion: 'reduce' })
	await seedQuestGuest(page)
	await page.goto('/timetable')
	const dialog = await openTicket(page, 'hype')
	await page.getByTestId('quest-go').click()
	await page.waitForURL(/view=tier/)
	await page
		.locator('tier-view')
		.getByRole('button', { name: QUEST_ARTISTS[1].name })
		.click()
	await page.getByTestId('tier-move-away').click()
	await tapTab(page, 'timetable')

	await expect(dialog.getByRole('status')).toHaveText(/会いに行こう/, {
		timeout: 15_000,
	})
	await expect(dialog.locator('.bit')).toHaveCount(0)
	// The message stands where the ticket was, not printed over its hook.
	const covered = await dialog.evaluate((el) => {
		const message = el.querySelector('.message') as HTMLElement
		const body = el.querySelector('.b-body') as HTMLElement
		const a = message.getBoundingClientRect()
		const b = body.getBoundingClientRect()
		return (
			a.left < b.right &&
			b.left < a.right &&
			a.top < b.bottom &&
			b.top < a.bottom
		)
	})
	expect(covered).toBe(false)
})

// The router rewrites a bare `href`, which unhooks the seal's ring of text.
test("the seal's ring text follows its ring", async ({ page }) => {
	await seedQuestGuest(page)
	await page.goto('/timetable')
	const dialog = await openTicket(page, 'sign-up')

	await expect(dialog.locator('.seal textPath')).toHaveAttribute(
		'href',
		'#quest-seal-ring',
	)
})

// The lane's `data-empty` is written after its ticket is drawn.
test('no frame shows a ticket and the dash in one lane', async ({ page }) => {
	await page.addInitScript(() => {
		const w = window as unknown as { __both: number }
		w.__both = 0
		const tick = (): void => {
			for (const ticket of document.querySelectorAll('.lane > quest-ticket')) {
				const lane = ticket.parentElement as HTMLElement
				if (getComputedStyle(lane, '::after').content !== 'none') w.__both++
			}
			requestAnimationFrame(tick)
		}
		requestAnimationFrame(tick)
	})
	await seedQuestGuest(page)
	await page.goto('/timetable')
	await reveal(page, 'sign-up')

	const both = await page.evaluate(
		() => (window as unknown as { __both: number }).__both,
	)
	expect(both).toBe(0)
})

import { StorageKeys } from '../../src/constants/storage-keys'
import { concertWire } from '../support/concert-wire'
import { mockFanRpc } from '../support/fan-auth'
import { tapTab } from '../support/fan-shell'
import {
	enableAnalytics,
	named,
	recordPostHog,
	type SentEvent,
} from '../support/posthog'
import {
	openTicket,
	QUEST_ARTISTS,
	questDialog,
	questGroups,
	reveal,
	seedQuestFan,
	seedQuestGuest,
	ticket,
	walkTickets,
} from '../support/quest'
import { expect, type Locator, type Page, test } from '../support/test'

/**
 * The quest ticket in the real app (OpenSpec `global/quest-ticket`): what only
 * a browser's layout, hit testing and `<dialog>` show.
 */

test.describe.configure({ timeout: 90_000 })
test.use({ viewport: { width: 412, height: 915 }, locale: 'ja-JP' })

const SPEC = 'components/infrastructure/fan/web/global/quest-ticket'

test(`@spec ${SPEC} "Spread down the list"`, async ({ page }) => {
	await seedQuestGuest(page)
	await page.goto('/timetable')
	await reveal(page, 'sign-up')

	const walked = await walkTickets(page)

	expect(walked.kinds).toHaveLength(3)
	// The places the session keeps name each ticket's date.
	const at = await page.evaluate(() => {
		const places = JSON.parse(
			sessionStorage.getItem('quest.places') ?? '[]',
		) as { dateKey: string }[]
		const keys = places.map((p) => p.dateKey)
		return keys.map((key) =>
			Math.round((Date.parse(key) - Date.parse(keys[0])) / 86_400_000),
		)
	})
	// The fixture has a date every second day: 4 dates are 8 days.
	expect(at).toEqual([0, 8, 16])
})

for (const fullFirstDate of [false, true]) {
	test.describe('on a small phone', () => {
		test.use({ viewport: { width: 360, height: 640 } })

		test(`@spec ${SPEC} "The Timetable opens"${fullFirstDate ? ' with a concert in every lane of the first date' : ''}`, async ({
			page,
		}) => {
			await seedQuestGuest(page, { fullFirstDate })
			await page.goto('/timetable')
			const first = ticket(page).first()
			await expect(first).toHaveAttribute('data-state', 'rest', {
				timeout: 30_000,
			})

			// Nothing was scrolled: the whole ticket is inside the list.
			await expect(first).toBeInViewport({ ratio: 1 })
			await expect(first).toHaveAttribute('data-quest', 'sign-up')
			if (fullFirstDate) {
				const lane = first.locator('xpath=ancestor::li[@data-lane]')
				await expect(lane).toHaveAttribute('data-lane', 'near')
				await expect(lane.locator('concert-card')).toHaveCount(1)
			}
		})
	})
}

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
	// The message stands where the ticket was, not printed over its hook. The
	// moves take 1 ms here, so the first frame of the message can precede them.
	const covered = () =>
		dialog.evaluate((el) => {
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
	await expect.poll(covered).toBe(false)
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

test(`@spec ${SPEC} "Home area asked first"`, async ({ page }) => {
	await seedQuestGuest(page)
	await page.addInitScript(() => {
		if (sessionStorage.getItem('__home_cleared')) return
		sessionStorage.setItem('__home_cleared', '1')
		localStorage.removeItem('guest.home')
	})
	await page.goto('/timetable')
	const prompt = page.locator('.home-area-prompt-dialog')
	await expect(prompt).toBeVisible({ timeout: 30_000 })
	// Longer than a ticket takes to enter once it is seen.
	// eslint-disable-next-line playwright/no-wait-for-timeout -- an absence check
	await page.waitForTimeout(1_500)
	await expect(
		ticket(page).and(page.locator(':not([data-state="wait"])')),
	).toHaveCount(0)

	await prompt.getByRole('button', { name: '東京', exact: true }).click()

	await expect(prompt).toBeHidden()
	await reveal(page, 'sign-up')
})

const PROMPT_CARD = 'components/infrastructure/fan/web/global/prompt-card'

test(`@spec ${SPEC} "Guest during onboarding" @spec ${PROMPT_CARD} "Guest during onboarding on the Timetable"`, async ({
	page,
}) => {
	// @spec components/infrastructure/fan/web/global/quest-ticket "Guest during onboarding"
	// @spec components/infrastructure/fan/web/global/prompt-card "Guest during onboarding on the Timetable"
	await seedQuestGuest(page, { dates: 0 })
	// A guest who follows no artist: arriving with follows and a home area
	// completes onboarding.
	await page.addInitScript(() => {
		if (sessionStorage.getItem('__onboarding_cleared')) return
		sessionStorage.setItem('__onboarding_cleared', '1')
		localStorage.removeItem('onboardingComplete')
		localStorage.setItem('guest.followedArtists', '[]')
	})
	await page.goto('/timetable')
	await expect(page.locator('timetable-grid state-placeholder')).toBeVisible({
		timeout: 30_000,
	})
	// eslint-disable-next-line playwright/no-wait-for-timeout -- an absence check
	await page.waitForTimeout(1_500)

	await expect(ticket(page)).toHaveCount(0)
	await expect(page.locator('.prompt-card')).toHaveCount(0)
	// The same screen offers tickets once onboarding is completed.
	await page.evaluate(() => localStorage.setItem('onboardingComplete', 'true'))
	await page.reload()
	await expect(ticket(page).first()).toBeAttached({ timeout: 30_000 })
})

test(`@spec ${SPEC} "push ticket"`, async ({ page }) => {
	await seedQuestFan(page)
	await page.goto('/timetable')

	const small = await reveal(page, 'push')

	await expect(small).toHaveAccessibleName(
		'チケット: 新着ライブは プッシュ通知で',
	)
	await expect(small.locator('.s-hook > span')).toHaveText([
		'新着ライブは',
		'プッシュ通知で',
	])
})

test(`@spec ${SPEC} "Scrolling to a ticket"`, async ({ page }) => {
	await seedQuestGuest(page)
	await page.goto('/timetable')
	await reveal(page, 'sign-up')
	// The next ticket down: built, not yet seen.
	const waiting = ticket(page).and(page.locator('[data-state="wait"]')).first()
	await expect(waiting).toBeAttached()
	const kind = (await waiting.getAttribute('data-quest')) ?? ''

	// Only its top edge comes into view.
	await waiting.evaluate((button) => {
		const list = button.closest('.concert-scroll') as HTMLElement
		const box = button.getBoundingClientRect()
		const edge = list.getBoundingClientRect().bottom
		list.scrollBy({
			top: box.top - edge + box.height * 0.25,
			behavior: 'instant',
		})
	})

	await expect(ticket(page, kind)).toHaveAttribute('data-state', 'fly', {
		timeout: 500,
	})
})

test(`@spec ${SPEC} "Pressing a ticket"`, async ({ page }) => {
	await seedQuestFan(page)
	await page.goto('/timetable')

	const dialog = await openTicket(page, 'journey')

	await expect(
		dialog.getByRole('heading', { name: /狙うのは\s*どのライブ？/ }),
	).toBeVisible()
	await expect(
		dialog.getByRole('button', { name: 'ライブを選ぶ' }),
	).toBeVisible()
	await expect(dialog.getByRole('button', { name: 'あとで' })).toBeVisible()
})

test(`@spec ${SPEC} "Closing without deciding"`, async ({ page }) => {
	await seedQuestGuest(page)
	await page.goto('/timetable')
	const closed = page.locator('dialog.quest-dialog[open]')
	const small = ticket(page, 'sign-up')

	await openTicket(page, 'sign-up')
	// Outside the ticket: the top corner of the dimmed Timetable.
	await page.mouse.click(8, 8)
	await expect(closed).toHaveCount(0)
	// A closed ticket is not lit, so the next one is waited for from the start.
	await expect(questDialog(page)).not.toHaveAttribute('data-lit')
	await expect(small).toHaveAttribute('data-state', 'rest')
	await expect(small).not.toHaveAttribute('data-lifted')

	await openTicket(page, 'sign-up')
	await page.keyboard.press('Escape')
	await expect(closed).toHaveCount(0)
	await expect(small).not.toHaveAttribute('data-lifted')
	await openTicket(page, 'sign-up')
})

test(`@spec ${SPEC} "share-lineup with two concerts in the lineup"`, async ({
	page,
}) => {
	const groups = questGroups(30) as { home: { id: { value: string } }[] }[]
	// The other Quests are set aside, so the share-lineup ticket is on the list.
	await page.addInitScript(() => {
		sessionStorage.setItem(
			'quest.declined',
			JSON.stringify(['push', 'journey', 'hype', 'share-tier-list']),
		)
	})
	await seedQuestFan(
		page,
		{},
		{
			'TicketJourneyService/List': {
				journeys: groups.slice(0, 2).map((group) => ({
					eventId: group.home[0].id,
					status: 'TICKET_JOURNEY_STATUS_PAID',
				})),
			},
			'ConcertService/ListFollowed': concertWire({ groups }),
		},
	)
	await page.goto('/timetable')

	await openTicket(page, 'share-lineup')
	await page.getByRole('button', { name: 'ポスターを作る' }).click()

	await expect(page).toHaveURL(/\/timetable\/pick$/)
	await expect(page.locator('timetable-pick-route')).toBeVisible()
})

test.describe('on an iPhone', () => {
	test.use({
		userAgent:
			'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
	})

	test(`@spec ${SPEC} "install on iPhone"`, async ({ page }) => {
		// iOS Safari has no install prompt of its own; this Chromium does.
		await page.addInitScript(() => {
			delete (window as unknown as { BeforeInstallPromptEvent?: unknown })
				.BeforeInstallPromptEvent
		})
		await seedQuestFan(page, { installOffer: true })
		await page.goto('/timetable')

		await openTicket(page, 'install')
		await page.getByRole('button', { name: 'Install', exact: true }).click()

		await expect(page.getByTestId('stage-setup-guide')).toBeVisible()
	})
})

/** Counts the sources the page starts: the paper sounds' noise and thud. */
async function recordSounds(page: Page): Promise<() => Promise<string[]>> {
	await page.addInitScript(() => {
		const w = window as unknown as { __sounds: string[] }
		w.__sounds = []
		const buffer = AudioBufferSourceNode.prototype.start
		AudioBufferSourceNode.prototype.start = function (...args) {
			if (this.context.state === 'running') {
				w.__sounds.push(`noise ${this.buffer?.duration.toFixed(2)}`)
			}
			return buffer.apply(this, args)
		}
		const tone = OscillatorNode.prototype.start
		OscillatorNode.prototype.start = function (...args) {
			if (this.context.state === 'running') w.__sounds.push('thud')
			return tone.apply(this, args)
		}
	})
	return () =>
		page.evaluate(() =>
			(window as unknown as { __sounds: string[] }).__sounds.splice(0),
		)
}

/** Does the hype Quest from its ticket and comes back to the Timetable. */
async function completeHype(
	page: Page,
	beforeReturn: () => Promise<unknown> = async () => {},
): Promise<void> {
	await openTicket(page, 'hype')
	await page.getByTestId('quest-go').click()
	await page.waitForURL(/view=tier/)
	await page
		.locator('tier-view')
		.getByRole('button', { name: QUEST_ARTISTS[1].name })
		.click()
	await page.getByTestId('tier-move-away').click()
	await beforeReturn()
	await tapTab(page, 'timetable')
	await expect(questDialog(page)).toHaveAttribute('data-torn', 'true', {
		timeout: 15_000,
	})
}

test(`@spec ${SPEC} "Stamp and tear"`, async ({ page }) => {
	const sounds = await recordSounds(page)
	await seedQuestGuest(page)
	await page.goto('/timetable')

	await completeHype(page, sounds)

	const heard = await sounds()
	// The stamp: its thud and the paper under it.
	expect(heard).toContain('thud')
	expect(heard).toContain('noise 0.12')
	// The perforation gives way click by click, then the tear.
	expect(heard.filter((s) => s === 'noise 0.06')).toHaveLength(8)
	expect(heard.filter((s) => s === 'noise 0.50')).toHaveLength(1)
})

test(`@spec ${SPEC} "Muted"`, async ({ page }) => {
	const sounds = await recordSounds(page)
	await page.addInitScript(() => localStorage.setItem('sound.muted', '1'))
	await seedQuestGuest(page)
	await page.goto('/timetable')

	// The motion runs to the torn ticket.
	await completeHype(page)
	await expect(page.locator('dialog.quest-dialog[open]')).toHaveCount(0, {
		timeout: 15_000,
	})

	expect(await sounds()).toEqual([])
})

// With analytics on the same presses send the events, so the check below it is
// not one that passes because nothing could be sent.
for (const analytics of [true, false]) {
	const title = analytics
		? 'ticket events reach PostHog'
		: `@spec ${SPEC} "Analytics off"`
	test(title, async ({ page }) => {
		// @spec components/infrastructure/fan/web/global/quest-ticket "Analytics off"
		await seedQuestGuest(page)
		await page.addInitScript((analytics) => {
			localStorage.setItem(
				'consent.state',
				JSON.stringify({ version: 2, analytics, sessionReplay: false }),
			)
		}, analytics)
		const events = await recordPostHog(page)
		await enableAnalytics(page)
		await page.goto('/timetable')

		await openTicket(page, 'sign-up')
		await page.getByTestId('quest-later').click()
		await expect(page.locator('dialog.quest-dialog[open]')).toHaveCount(0)

		const sent = (): string[] =>
			events.map((e) => e.event).filter((name) => name.startsWith('quest.'))
		if (analytics) {
			await expect
				.poll(sent, { timeout: 20_000 })
				.toEqual(
					expect.arrayContaining([
						'quest.ticket.shown',
						'quest.ticket.opened',
						'quest.ticket.declined',
					]),
				)
		} else {
			// eslint-disable-next-line playwright/no-wait-for-timeout -- an absence check; the SDK batches for a few seconds
			await page.waitForTimeout(6_000)
			expect(sent()).toEqual([])
		}
	})
}

test(`@spec ${SPEC} "Pressing a ticket" the small ticket is swapped without a fade`, async ({
	page,
}) => {
	// @spec components/infrastructure/fan/web/global/quest-ticket "Pressing a ticket"
	await seedQuestGuest(page)
	await page.goto('/timetable')
	const small = await reveal(page, 'sign-up')
	// The button's opacity as drawn at the very change of `data-lifted`.
	await small.evaluate((button) => {
		const w = window as unknown as { __swaps: string[] }
		w.__swaps = []
		new MutationObserver(() => {
			const lifted = button.hasAttribute('data-lifted')
			w.__swaps.push(
				`${lifted ? 'lifted' : 'back'} ${getComputedStyle(button).opacity}`,
			)
		}).observe(button, { attributeFilter: ['data-lifted'] })
	})

	await openTicket(page, 'sign-up')
	await page.keyboard.press('Escape')
	await expect(page.locator('dialog.quest-dialog[open]')).toHaveCount(0)

	expect(
		await page.evaluate(
			() => (window as unknown as { __swaps: string[] }).__swaps,
		),
	).toEqual(['lifted 0', 'back 1'])
})

test(`@spec ${SPEC} "Closing without deciding" the ticket rises from and lands on the small one`, async ({
	page,
}) => {
	// @spec components/infrastructure/fan/web/global/quest-ticket "Closing without deciding"
	// The first and last frame of each move of the opened ticket.
	await page.addInitScript(() => {
		const w = window as unknown as { __moves: string[][] }
		w.__moves = []
		const animate = Element.prototype.animate
		Element.prototype.animate = function (frames, options) {
			if (this.classList.contains('big') && Array.isArray(frames)) {
				w.__moves.push([
					String(frames[0].transform),
					String(frames[frames.length - 1].transform),
				])
			}
			return animate.call(this, frames, options)
		}
	})
	await seedQuestGuest(page)
	await page.goto('/timetable')
	const small = await reveal(page, 'sign-up')
	const button = await small.evaluate((el) => {
		const box = el.getBoundingClientRect()
		return {
			x: box.x + box.width / 2 - window.innerWidth / 2,
			y: box.y + box.height / 2 - window.innerHeight / 2,
			width: box.width,
			height: box.height,
		}
	})

	const dialog = await openTicket(page, 'sign-up')
	const big = await dialog.locator('.big').evaluate((el: HTMLElement) => ({
		width: el.offsetWidth,
		height: el.offsetHeight,
	}))
	await page.keyboard.press('Escape')
	await expect(page.locator('dialog.quest-dialog[open]')).toHaveCount(0)

	const moves = await page.evaluate(
		() => (window as unknown as { __moves: string[][] }).__moves,
	)
	expect(moves).toHaveLength(2)
	for (const transform of [moves[0][0], moves[1][1]]) {
		const [x, y] = (/translate3d\(([^)]*)\)/.exec(transform)?.[1] ?? '')
			.split(',')
			.map(Number.parseFloat)
		const [sx, sy] = (/scale\(([^)]*)\)/.exec(transform)?.[1] ?? '')
			.split(',')
			.map(Number.parseFloat)
		expect(x).toBeCloseTo(button.x, 0)
		expect(y).toBeCloseTo(button.y, 0)
		expect(sx * big.width).toBeCloseTo(button.width, 0)
		expect(sy * big.height).toBeCloseTo(button.height, 0)
	}
})

test('a ticket opened only to be stamped is not lit', async ({ page }) => {
	await seedQuestGuest(page)
	await page.addInitScript(() => {
		const w = window as unknown as { __lit: number }
		w.__lit = 0
		new MutationObserver((records) => {
			for (const record of records) {
				const target = record.target as Element
				if (target.hasAttribute('data-lit')) w.__lit++
			}
		}).observe(document, { subtree: true, attributeFilter: ['data-lit'] })
	})
	await page.goto('/timetable')

	await completeHype(page, () =>
		page.evaluate(() => {
			;(window as unknown as { __lit: number }).__lit = 0
		}),
	)
	await expect(page.locator('dialog.quest-dialog[open]')).toHaveCount(0, {
		timeout: 15_000,
	})

	expect(
		await page.evaluate(() => (window as unknown as { __lit: number }).__lit),
	).toBe(0)
})

for (const { motion, behavior } of [
	{ motion: 'no-preference', behavior: 'smooth' },
	{ motion: 'reduce', behavior: 'auto' },
] as const) {
	test(`@spec ${SPEC} "Next in line" its lane is scrolled into view (${behavior})`, async ({
		page,
	}) => {
		// @spec components/infrastructure/fan/web/global/quest-ticket "Next in line"
		await page.emulateMedia({ reducedMotion: motion })
		await page.addInitScript(() => {
			const w = window as unknown as { __scrolled: string[] }
			w.__scrolled = []
			const scroll = Element.prototype.scrollIntoView
			Element.prototype.scrollIntoView = function (options) {
				if (this.classList.contains('lane') && typeof options === 'object') {
					const quest = (this as Element).querySelector<HTMLElement>(
						'[data-quest]',
					)
					w.__scrolled.push(`${quest?.dataset.quest} ${options.behavior}`)
				}
				return scroll.call(this, options)
			}
		})
		await seedQuestGuest(page)
		// Following four keeps the follow ticket out, so a fourth Quest
		// (share-tier-list) waits for the hype ticket's place.
		await page.addInitScript(() => {
			if (sessionStorage.getItem('__four_followed')) return
			sessionStorage.setItem('__four_followed', '1')
			const follows = JSON.parse(
				localStorage.getItem('guest.followedArtists') ?? '[]',
			)
			localStorage.setItem(
				'guest.followedArtists',
				JSON.stringify(follows.slice(0, 4)),
			)
		})
		await page.goto('/timetable')

		await completeHype(page)
		await expect(page.locator('dialog.quest-dialog[open]')).toHaveCount(0, {
			timeout: 15_000,
		})

		const scrolled = (): Promise<string[]> =>
			page.evaluate(
				() => (window as unknown as { __scrolled: string[] }).__scrolled,
			)
		await expect.poll(scrolled).toEqual([`share-tier-list ${behavior}`])
		await expect(ticket(page, 'share-tier-list')).toBeInViewport()
	})
}

test(`@spec ${SPEC} "Scrolling to a ticket" the foil seal shifts as the list scrolls`, async ({
	page,
}) => {
	// @spec components/infrastructure/fan/web/global/quest-ticket "Scrolling to a ticket"
	await seedQuestGuest(page)
	await page.goto('/timetable')
	const small = await reveal(page, 'sign-up')

	// The foil animation's progress with the ticket `by` px from the middle.
	const progressAfter = async (by: number): Promise<number | null> => {
		await page
			.getByTestId('concert-scroll')
			.evaluate(
				(list, by) => list.scrollBy({ top: by, behavior: 'instant' }),
				by,
			)
		return small.evaluate(async (button) => {
			// A scroll timeline is sampled with the next frame.
			await new Promise((done) =>
				requestAnimationFrame(() => requestAnimationFrame(() => done(null))),
			)
			const foil = button
				.getAnimations({ subtree: true })
				.find((a) => (a as CSSAnimation).animationName === 'quest-foil')
			return foil?.effect?.getComputedTiming().progress ?? null
		})
	}

	const middle = await progressAfter(0)
	const higher = await progressAfter(200)

	expect(middle).not.toBeNull()
	expect(higher).toBeGreaterThan((middle as number) + 0.05)
})

test(`@spec ${SPEC} "Reduced motion" the message starts at the top of its line`, async ({
	page,
}) => {
	// @spec components/infrastructure/fan/web/global/quest-ticket "Reduced motion"
	await page.emulateMedia({ reducedMotion: 'reduce' })
	await seedQuestGuest(page)
	await page.goto('/timetable')
	// Nothing is said before a Quest is done.
	const dialog = await openTicket(page, 'sign-up')
	await expect(dialog.getByRole('status')).toHaveText('')
	await page.keyboard.press('Escape')
	await expect(page.locator('dialog.quest-dialog[open]')).toHaveCount(0)
	await completeHype(page)
	const message = questDialog(page).getByRole('status')
	await expect(message).toHaveText(/会いに行こう/)

	// How many lines down from the top of the <p> its first character is drawn.
	const linesDown = await message.evaluate((p) => {
		const walker = document.createTreeWalker(p, NodeFilter.SHOW_TEXT)
		for (let node = walker.nextNode(); node; node = walker.nextNode()) {
			const at = node.textContent?.search(/\S/) ?? -1
			if (at < 0) continue
			const range = document.createRange()
			range.setStart(node, at)
			range.setEnd(node, at + 1)
			const top = range.getBoundingClientRect().top
			const lineHeight = Number.parseFloat(getComputedStyle(p).lineHeight)
			return (top - p.getBoundingClientRect().top) / lineHeight
		}
		return Number.NaN
	})

	expect(linesDown).toBeLessThan(0.5)
})

/** The `quest.completed` events sent so far. */
const completedQuests = (events: SentEvent[]) =>
	named(events, 'quest.completed').map(({ properties }) => ({
		quest: properties.quest,
		ticket_opened: properties.ticket_opened,
	}))

/** Keeps the fan's answer about analytics, so that no notice asks for it. */
async function answerConsent(page: Page, analytics: boolean): Promise<void> {
	await page.addInitScript((analytics) => {
		localStorage.setItem(
			'consent.state',
			JSON.stringify({ version: 2, analytics, sessionReplay: false }),
		)
	}, analytics)
}

/** Sets a hype level on My Artists without the ticket, and comes back. */
async function setHypeWithoutTicket(page: Page): Promise<void> {
	await page.goto('/timetable')
	await reveal(page, 'hype')
	await tapTab(page, 'my-artists')
	await page.goto('/my-artists?view=tier')
	await page
		.locator('tier-view')
		.getByRole('button', { name: QUEST_ARTISTS[1].name })
		.click()
	await page.getByTestId('tier-move-away').click()
	await tapTab(page, 'timetable')
	// The hype ticket is gone: the Timetable found the Quest done.
	await reveal(page, 'sign-up')
	await expect(ticket(page, 'hype')).toHaveCount(0)
}

test(`@spec ${SPEC} "Done without its ticket" reaches PostHog once`, async ({
	page,
}) => {
	await seedQuestGuest(page)
	await answerConsent(page, true)
	const events = await recordPostHog(page)
	await enableAnalytics(page)

	await setHypeWithoutTicket(page)
	await expect
		.poll(() => completedQuests(events), { timeout: 20_000 })
		.toEqual([{ quest: 'hype', ticket_opened: false }])

	// Seen again after a new start: a later event arrives, a second one does not.
	await page.goto('/timetable')
	await openTicket(page, 'sign-up')
	await expect
		.poll(() => named(events, 'quest.ticket.opened').length, {
			timeout: 20_000,
		})
		.toBe(1)
	expect(completedQuests(events)).toHaveLength(1)
})

test(`@spec ${SPEC} "Done from its ticket" reaches PostHog once`, async ({
	page,
}) => {
	await seedQuestGuest(page)
	await answerConsent(page, true)
	const events = await recordPostHog(page)
	await enableAnalytics(page)
	await page.goto('/timetable')

	await completeHype(page)

	await expect
		.poll(() => completedQuests(events), { timeout: 20_000 })
		.toEqual([{ quest: 'hype', ticket_opened: true }])
})

test('a Quest done with analytics off sends nothing', async ({ page }) => {
	await seedQuestGuest(page)
	await answerConsent(page, false)
	const events = await recordPostHog(page)
	await enableAnalytics(page)

	await setHypeWithoutTicket(page)

	// eslint-disable-next-line playwright/no-wait-for-timeout -- an absence check; the SDK batches for a few seconds
	await page.waitForTimeout(6_000)
	expect(completedQuests(events)).toEqual([])
})

// The store is built at boot, so a sign-out after a reload clears the record
// even when no screen that reads it was opened.
test("a sign-out elsewhere than the Timetable forgets the fan's tickets", async ({
	page,
}) => {
	// The identity provider's end of session, then back to the app.
	await page.route('**/oidc/v1/end_session**', (route) =>
		route.fulfill({ status: 200, contentType: 'text/html', body: '' }),
	)
	await seedQuestFan(page)
	await page.goto('/settings')
	await page.evaluate(() =>
		sessionStorage.setItem('quest.declined', JSON.stringify(['follow'])),
	)
	await page.reload()

	await page.getByRole('button', { name: 'サインアウト', exact: true }).click()
	const ended = page.waitForURL(/end_session/)
	await page
		.getByRole('alertdialog')
		.getByRole('button', { name: 'サインアウト' })
		.click()
	await ended
	await page.goto('/settings')

	expect(
		await page.evaluate(() => sessionStorage.getItem('quest.declined')),
	).toBe('[]')
})

test(`@spec ${SPEC} "Reduced motion" holds with the app's Animation setting off`, async ({
	page,
}) => {
	// @spec components/infrastructure/fan/web/global/quest-ticket "Reduced motion"
	await page.addInitScript(
		(key) => localStorage.setItem(key, 'off'),
		StorageKeys.animation,
	)
	await seedQuestGuest(page)
	await page.goto('/timetable')
	const ticket = await reveal(page, 'sign-up')
	const animationOf = (locator: Locator, pseudo: string) =>
		locator.evaluate((el, p) => getComputedStyle(el, p).animationName, pseudo)

	expect(await animationOf(ticket.locator('.foil').first(), '::before')).toBe(
		'none',
	)
	const dialog = await openTicket(page, 'sign-up')
	await expect(dialog).toHaveAttribute('data-lit', 'true')
	expect(await animationOf(dialog.locator('.sheen'), '::before')).toBe('none')
})

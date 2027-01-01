import { expect, type Locator, type Page } from '@playwright/test'

import { concertWire } from './concert-wire'
import { fakeId } from './fake-id'
import { mockFanRpc, type RpcCall } from './fan-auth'
import { seedSignedInFan } from './fan-shell'
import { localDate } from './timetable'

/**
 * The quest tickets on a mocked backend: a guest who follows five artists (the
 * follow Quest is done without a ticket), with a HOME concert every other day,
 * so the NEAR and AWAY lanes of every date are free for tickets.
 */

export const QUEST_ARTISTS = [
	'YOASOBI',
	'Vaundy',
	'King Gnu',
	'Ado',
	'Aimer',
].map((name, i) => ({ id: fakeId(`quest-artist-${i}`), name, mbid: '' }))

export function questGroups(
	count: number,
	{ fullFirstDate = false }: { fullFirstDate?: boolean } = {},
): unknown[] {
	return Array.from({ length: count }, (_, i) => {
		const day = 1 + i * 2
		const group = {
			date: localDate(day),
			home: [
				{
					id: { value: fakeId(`quest-h-${day}`) },
					performers: [
						{
							id: { value: QUEST_ARTISTS[i % 5].id },
							name: { value: QUEST_ARTISTS[i % 5].name },
						},
					],
					series: {
						id: { value: fakeId(`quest-s-${day}`) },
						title: { value: 'Live' },
					},
					localDate: localDate(day),
					venue: { name: { value: 'Zepp' }, adminArea: { value: 'JP-13' } },
				},
			],
			nearby: [] as unknown[],
			away: [] as unknown[],
		}
		if (i === 0 && fullFirstDate) {
			// Every lane holds a concert, NEAR the fewest.
			const copy = (id: string) => ({
				...group.home[0],
				id: { value: fakeId(id) },
			})
			group.home.push(copy('quest-h-second'))
			group.nearby = [copy('quest-n')]
			group.away = [copy('quest-a'), copy('quest-a-second')]
		}
		return group
	})
}

/** A guest who completed onboarding, seeded once per browser context. */
export async function seedQuestGuest(
	page: Page,
	{
		dates = 30,
		fullFirstDate = false,
	}: { dates?: number; fullFirstDate?: boolean } = {},
): Promise<void> {
	await page.context().addInitScript((artists) => {
		if (localStorage.getItem('__quest_seeded')) return
		localStorage.setItem('__quest_seeded', '1')
		localStorage.setItem('onboardingComplete', 'true')
		localStorage.setItem('onboarding.celebrationShown', '1')
		localStorage.setItem('onboarding.helpSeen:timetable', '1')
		localStorage.setItem('onboarding.helpSeen:my-artists', '1')
		localStorage.setItem('ui.notificationPromptDismissed', 'true')
		localStorage.setItem('pwa.installed', 'true')
		localStorage.setItem('guest.home', 'JP-13')
		localStorage.setItem(
			'guest.followedArtists',
			JSON.stringify(artists.map((artist) => ({ artist, hype: 'nearby' }))),
		)
	}, QUEST_ARTISTS)
	await mockFanRpc(page, {
		'ConcertService/ListByArtists': concertWire({
			groups: questGroups(dates, { fullFirstDate }),
		}),
	})
}

/**
 * A signed-in fan who follows five artists, with a concert every other day:
 * push, journey and hype are the three tickets. Installing is offered only
 * with `installOffer`.
 */
export async function seedQuestFan(
	page: Page,
	{ installOffer = false }: { installOffer?: boolean } = {},
	answers: Parameters<typeof mockFanRpc>[1] = {},
): Promise<RpcCall[]> {
	await page.context().addInitScript(() => {
		localStorage.setItem('onboarding.helpSeen:timetable', '1')
		localStorage.setItem('ui.notificationPromptDismissed', 'true')
	})
	await seedSignedInFan(page, { installOffer })
	return mockFanRpc(page, {
		'UserService/Get': {
			user: {
				id: { value: '00000000-0000-4000-8000-d00000000002' },
				email: { value: 'fan@example.com' },
				emailVerified: true,
				home: { countryCode: 'JP', level1: 'JP-13' },
			},
		},
		'FollowService/List': {
			artists: QUEST_ARTISTS.map((a) => ({
				artist: { id: { value: a.id }, name: { value: a.name } },
				hype: 'HYPE_TYPE_NEARBY',
			})),
		},
		'ConcertService/ListFollowed': concertWire({ groups: questGroups(30) }),
		...answers,
	})
}

export const ticket = (page: Page, kind?: string): Locator =>
	page.locator(
		`timetable-grid [data-testid="quest-ticket"]${kind ? `[data-quest="${kind}"]` : ''}`,
	)

export const questDialog = (page: Page): Locator =>
	page.getByTestId('quest-dialog')

/**
 * Scroll down the Timetable until the ticket is built (only a window of the
 * dates is), bring it into view and wait until it has flown in.
 */
export async function reveal(page: Page, kind: string): Promise<Locator> {
	const small = ticket(page, kind)
	await expect(ticket(page).first()).toBeAttached({ timeout: 30_000 })
	await expect(async () => {
		if ((await small.count()) === 0) {
			await page
				.getByTestId('concert-scroll')
				.evaluate((el) => el.scrollBy({ top: 500, behavior: 'instant' }))
		}
		await expect(small).toBeAttached({ timeout: 500 })
	}).toPass({ timeout: 20_000 })
	await small.evaluate((el) =>
		el.scrollIntoView({ block: 'center', behavior: 'instant' }),
	)
	await expect(small).toHaveAttribute('data-state', 'rest', { timeout: 10_000 })
	return small
}

/** Press the ticket and wait until it has risen. */
export async function openTicket(page: Page, kind: string): Promise<Locator> {
	const small = await reveal(page, kind)
	await small.click()
	const dialog = questDialog(page)
	await expect(dialog).toHaveAttribute('data-lit', 'true', { timeout: 10_000 })
	return dialog
}

/**
 * Every ticket the Timetable holds, from its top to its bottom, and the most
 * that any scroll position showed at once.
 */
export function walkTickets(
	page: Page,
): Promise<{ kinds: string[]; most: number }> {
	return page.getByTestId('concert-scroll').evaluate(async (list) => {
		const kinds = new Set<string>()
		let most = 0
		for (let top = 0; ; top += 40) {
			list.scrollTo({ top, behavior: 'instant' })
			// The date window grows in the frames after a scroll.
			await new Promise((done) =>
				requestAnimationFrame(() => requestAnimationFrame(() => done(null))),
			)
			const view = list.getBoundingClientRect()
			const inView = [
				...list.querySelectorAll<HTMLElement>('[data-testid="quest-ticket"]'),
			].filter((ticket) => {
				const box = ticket.getBoundingClientRect()
				return box.bottom > view.top && box.top < view.bottom
			})
			for (const ticket of inView) kinds.add(ticket.dataset.quest ?? '')
			most = Math.max(most, inView.length)
			if (top >= list.scrollHeight - list.clientHeight) break
		}
		list.scrollTo({ top: 0, behavior: 'instant' })
		return { kinds: [...kinds].sort(), most }
	})
}

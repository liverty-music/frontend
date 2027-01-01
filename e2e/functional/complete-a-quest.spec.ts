import { concertWire } from '../support/concert-wire'
import { callsOf, mockFanRpc } from '../support/fan-auth'
import { seedSignedInFan, tapTab } from '../support/fan-shell'
import { flowShot } from '../support/flow-shot'
import {
	openTicket,
	QUEST_ARTISTS,
	questDialog,
	questGroups,
	reveal,
	seedQuestGuest,
	ticket,
	walkTickets,
} from '../support/quest'
import { expect, type Page, test } from '../support/test'

/**
 * A fan does a Quest from its ticket and sees it torn off, or declines it and
 * finds it again (OpenSpec `stories/complete-a-quest`), in the real app on a
 * mocked backend.
 */

test.describe.configure({ timeout: 90_000 })
test.use({ viewport: { width: 412, height: 915 }, locale: 'ja-JP' })

const STORY = 'stories/complete-a-quest'

/** The stamp, the tear and the message of the opened ticket. */
async function expectTorn(page: Page, message: RegExp): Promise<void> {
	const dialog = questDialog(page)
	await expect(dialog).toHaveAttribute('data-torn', 'true', { timeout: 15_000 })
	await expect(dialog.getByRole('status')).toHaveText(message)
}

const closed = (page: Page) =>
	expect(page.locator('dialog.quest-dialog[open]')).toHaveCount(0, {
		timeout: 10_000,
	})

test(
	`@spec ${STORY} "Guest changes a hype level from the ticket"`,
	{ tag: '@flow' },
	async ({ page }) => {
		await seedQuestGuest(page)
		await page.goto('/timetable')

		await reveal(page, 'hype')
		await flowShot(page, 'Timetable: the hype ticket in an empty lane')
		await openTicket(page, 'hype')
		await flowShot(page, 'The opened hype ticket')
		await page.getByTestId('quest-go').click()

		await expect(page).toHaveURL(/\/my-artists\?view=tier$/)
		await page.getByRole('button', { name: QUEST_ARTISTS[1].name }).click()
		await page.getByTestId('tier-move-away').click()
		await flowShot(page, 'My Artists: an artist moved to AWAY')
		await tapTab(page, 'timetable')

		await expectTorn(page, /会いに行こう/)
		await flowShot(page, 'Timetable: the ticket is stamped and torn')
		await closed(page)
		// The scenario also has the next ticket flutter in. A guest who follows
		// five artists has three Quests, all of them already shown, so there is
		// none to bring: the signed-in scenario below asserts it.
		await expect(ticket(page, 'hype')).toHaveCount(0)
		await flowShot(page, 'Timetable: the hype ticket is gone')

		// The app opened again: a new session on the same device.
		const again = await page.context().newPage()
		await page.close()
		await seedQuestGuest(again)
		await again.goto('/timetable')
		await reveal(again, 'sign-up')
		const { kinds } = await walkTickets(again)
		expect(kinds).toContain('share-tier-list')
		expect(kinds).not.toContain('hype')
		await expect(again.locator('dialog.quest-dialog[open]')).toHaveCount(0)
	},
)

test(
	`@spec ${STORY} "Signed-in fan turns push on from the ticket"`,
	{ tag: '@flow' },
	async ({ page }) => {
		// A browser that has not been asked yet, and grants when asked. Headless
		// Chromium has no push service to subscribe with.
		await page.addInitScript(() => {
			let permission: NotificationPermission = 'default'
			Object.defineProperty(Notification, 'permission', {
				get: () => permission,
			})
			Notification.requestPermission = async () => {
				permission = 'granted'
				return permission
			}
			const query = navigator.permissions.query.bind(navigator.permissions)
			navigator.permissions.query = (descriptor) =>
				descriptor.name === 'notifications'
					? Promise.resolve(undefined as unknown as PermissionStatus)
					: query(descriptor)
			let subscription: object | null = null
			const pushManager = {
				getSubscription: async () => subscription,
				subscribe: async () => {
					subscription = {
						toJSON: () => ({
							endpoint: 'https://push.example.com/quest',
							keys: { p256dh: 'p256dh', auth: 'auth' },
						}),
					}
					return subscription
				},
			}
			Object.defineProperty(ServiceWorkerContainer.prototype, 'ready', {
				get: () => Promise.resolve({ pushManager }),
			})
		})
		const calls = await seedSignedInFanWithConcerts(page)
		await page.goto('/timetable')

		await openTicket(page, 'push')
		await flowShot(page, 'The opened push ticket')
		await page.getByTestId('quest-go').click()

		await expectTorn(page, /新着ライブを/)
		await flowShot(page, 'Timetable: the push ticket is stamped and torn')
		await expect
			.poll(() => calls.filter((c) => /Push.*\/Create$/.test(c.method)).length)
			.toBe(1)
		expect(callsOf(calls, 'UserService/Create')).toHaveLength(0)
		await closed(page)
		await expect(ticket(page, 'push')).toHaveCount(0)
		// The next Quest in priority order that was not shown.
		// @spec components/infrastructure/fan/web/global/quest-ticket "Next in line"
		await reveal(page, 'share-tier-list')
		await flowShot(page, 'Timetable: the next ticket')
	},
)

test(
	`@spec ${STORY} "あとで then reopen"`,
	{ tag: '@flow' },
	async ({ page }) => {
		await seedQuestGuest(page)
		await page.goto('/timetable')

		await openTicket(page, 'hype')
		await page.getByTestId('quest-later').click()
		await closed(page)
		await expect(ticket(page, 'hype')).toHaveCount(0)
		await flowShot(page, 'Timetable: the declined ticket is gone')

		// Not offered again in this session, even after leaving the screen.
		await tapTab(page, 'my-artists')
		await tapTab(page, 'timetable')
		await expect(ticket(page).first()).toBeAttached()
		expect((await walkTickets(page)).kinds).not.toContain('hype')

		const again = await page.context().newPage()
		await page.close()
		await seedQuestGuest(again)
		await again.goto('/timetable')
		await reveal(again, 'hype')
		await flowShot(again, 'Timetable: offered again in the next session')
	},
)

/** A signed-in fan who follows five artists, with a month of concerts. */
async function seedSignedInFanWithConcerts(page: Page) {
	await page.context().addInitScript(() => {
		localStorage.setItem('onboarding.helpSeen:timetable', '1')
		localStorage.setItem('ui.notificationPromptDismissed', 'true')
	})
	await seedSignedInFan(page)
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
		'PushSubscriptionService/Create': {
			subscription: {
				endpoint: { value: 'https://push.example.com/quest' },
			},
		},
	})
}

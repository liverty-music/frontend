import { I18N } from '@aurelia/i18n'
import { IRouter } from '@aurelia/router'
import { EventAggregator, IEventAggregator, Registration } from 'aurelia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { createTestContainer } from '../../../test/helpers/create-container'
import type { QuestTicketDialog } from '../../components/quest-ticket-dialog/quest-ticket-dialog'
import type { DateGroup } from '../../entities/concert'
import type { QuestKind } from '../../entities/quest'
import { IAnalyticsService } from '../../lib/analytics/analytics-service'
import { IAnimationPreference } from '../../services/animation-preference'
import { IAuthService } from '../../services/auth-service'
import { IBottomSheetTracker } from '../../services/bottom-sheet-tracker'
import { SignedOut } from '../../services/events/signed-out'
import { UserLoaded } from '../../services/events/user-loaded'
import { IFollowStore } from '../../services/follow-store'
import { INotificationPromptService } from '../../services/notification-prompt-service'
import { IPromptCoordinator } from '../../services/prompt-coordinator'
import { IPwaInstallService } from '../../services/pwa-install-service'
import { IQuestStore } from '../../services/quest-store'
import { ITicketJourneyStore } from '../../services/ticket-journey-store'
import { QuestBoard } from './quest-board'

/** Dates with no concert in any lane. */
function emptyDates(count: number): DateGroup[] {
	return Array.from({ length: count }, (_, i) => ({
		dateKey: `2027-02-${String(i + 1).padStart(2, '0')}`,
		isFirstOfMonth: i === 0,
		home: [],
		nearby: [],
		away: [],
	}))
}

describe('QuestBoard', () => {
	const auth = { isAuthenticated: true, signUp: vi.fn() }
	const follows = {
		followedCount: 4,
		fanHasSetHype: false,
		guestFollows: [] as unknown[],
	}
	const journeys = { journeyMap: new Map<string, string>(), known: true }
	const pwa = {
		isOfferedInstalling: false,
		isInstalled: false,
		startInstall: vi.fn(),
	}
	const push = {
		canReceivePush: true,
		isAllowed: false,
		isBlocked: false,
		isKnownUnregistered: false,
		pushState: vi.fn(),
		accept: vi.fn(),
	}
	const analytics = { capture: vi.fn() }
	const router = { load: vi.fn() }
	let events: IEventAggregator
	const lineup = { lineupCount: 0, candidateCount: 2 }
	const animation = { enabled: true, reducedMotion: false }

	function dialog() {
		const fake = {
			isOpen: false,
			kind: null as QuestKind | null,
			notice: null as string | null,
			open: vi.fn(async (kind: QuestKind) => {
				fake.isOpen = true
				fake.kind = kind
			}),
			settle: vi.fn(async () => {
				fake.isOpen = false
			}),
			finish: vi.fn(async () => {}),
		}
		return fake
	}

	function board() {
		const listeners: (() => void)[] = []
		const prompts = {
			notify: () => {
				for (const listener of listeners) listener()
			},
		}
		const container = createTestContainer(
			Registration.instance(IAuthService, auth),
			Registration.instance(IAnimationPreference, animation),
			Registration.instance(IFollowStore, follows),
			Registration.instance(ITicketJourneyStore, journeys),
			Registration.instance(IPwaInstallService, pwa),
			Registration.instance(INotificationPromptService, push),
			Registration.instance(IBottomSheetTracker, {
				openCount: 0,
				onChange: () => () => {},
			}),
			Registration.instance(IPromptCoordinator, {
				isHomeAreaPromptOpen: false,
				isCelebrationOpen: false,
				onChange: (listener: () => void) => {
					listeners.push(listener)
					return () => {}
				},
			}),
			Registration.instance(IAnalyticsService, analytics),
			Registration.instance(IRouter, router),
			Registration.instance(IEventAggregator, events),
		)
		// Not the helper's default, so the sign-up shows it reads the app's.
		container.get(I18N).getLocale = () => 'en'
		const sut = container.invoke(QuestBoard)
		const fake = dialog()
		sut.dialog = fake as unknown as QuestTicketDialog
		return { sut, dialog: fake, prompts, container }
	}

	const shown = (sut: QuestBoard): QuestKind[] =>
		Object.values(sut.rows).flatMap((lanes) =>
			Object.values(lanes).flatMap((slots) => slots.map((s) => s.kind)),
		)

	/** The shown Quests from the top of the Timetable to the bottom. */
	const topToBottom = (sut: QuestBoard): QuestKind[] =>
		Object.entries(sut.rows)
			.sort(([a], [b]) => a.localeCompare(b))
			.flatMap(([, lanes]) =>
				Object.values(lanes).flatMap((slots) => slots.map((s) => s.kind)),
			)

	beforeEach(() => {
		events = new EventAggregator()
		sessionStorage.clear()
		localStorage.clear()
		auth.isAuthenticated = true
		follows.followedCount = 4
		follows.fanHasSetHype = false
		follows.guestFollows = []
		journeys.journeyMap = new Map()
		pwa.isOfferedInstalling = false
		pwa.isInstalled = false
		push.isAllowed = false
		push.pushState.mockResolvedValue('offerable')
		vi.clearAllMocks()
	})

	afterEach(() => {
		sessionStorage.clear()
	})

	// @spec components/infrastructure/fan/web/global/quest-ticket "Slow font"
	it('places the tickets with the rows, not waiting for the push state', async () => {
		push.pushState.mockReturnValue(new Promise(() => {}))
		const { sut } = board()
		void sut.refresh()

		await sut.show({ dates: emptyDates(30), hideAway: false, lineup })

		expect(shown(sut)).toHaveLength(3)
	})

	// @spec components/infrastructure/fan/web/global/quest-ticket "Three of five"
	it('shows the three Quests of highest priority', async () => {
		const { sut } = board()
		await sut.refresh()
		await sut.show({ dates: emptyDates(30), hideAway: false, lineup })

		expect(shown(sut).sort()).toEqual(['follow', 'journey', 'push'])
	})

	// @spec components/infrastructure/fan/web/global/quest-ticket "Filtered"
	it('shows none while no ticket may be shown', async () => {
		const { sut } = board()
		await sut.refresh()
		await sut.show({ dates: emptyDates(30), hideAway: false, lineup })
		await sut.show({ dates: null, hideAway: false, lineup })

		expect(shown(sut)).toEqual([])
	})

	// @spec components/infrastructure/fan/web/global/quest-ticket "Signed-in fan with no concerts"
	it('stands three tickets in one row on an empty Timetable', async () => {
		const { sut } = board()
		await sut.refresh()
		await sut.show({ dates: [], hideAway: false, lineup })

		expect(Object.keys(sut.rows)).toEqual([''])
		expect(Object.keys(sut.rows['']).sort()).toEqual(['away', 'home', 'near'])
	})

	// @spec components/infrastructure/fan/web/global/quest-ticket "Declined"
	it('leaves the lane of a declined ticket empty', async () => {
		const { sut } = board()
		await sut.refresh()
		await sut.show({ dates: emptyDates(30), hideAway: false, lineup })
		const lanes = (key: string) => Object.keys(sut.rows[key] ?? {})
		const date = Object.keys(sut.rows).find((key) =>
			Object.values(sut.rows[key]).some((s) => s[0].kind === 'journey'),
		) as string
		const [lane] = lanes(date)

		sut.decline('journey')
		await sut.closed('journey')

		expect(shown(sut)).not.toContain('journey')
		expect(lanes(date)).not.toContain(lane)
	})

	// @spec components/infrastructure/fan/web/global/quest-ticket "follow"
	it('opens Discovery from the follow ticket', async () => {
		const { sut, dialog } = board()

		await sut.act('follow')

		expect(dialog.settle).toHaveBeenCalled()
		expect(router.load).toHaveBeenCalledWith('discovery')
	})

	// @spec components/infrastructure/fan/web/global/quest-ticket "push"
	it("asks the browser's permission at once from the push ticket", async () => {
		push.accept.mockResolvedValue('denied')
		const { sut, dialog } = board()

		const acting = sut.act('push')
		expect(push.accept).toHaveBeenCalledWith({
			source: 'quest_ticket',
			inline: true,
		})
		await acting

		// @spec components/infrastructure/fan/web/global/quest-ticket "Blocked at the browser prompt"
		expect(dialog.notice).toBe('blocked')
		expect(dialog.settle).not.toHaveBeenCalled()
	})

	it('opens the push ticket without waiting for the backend', async () => {
		push.pushState.mockReturnValue(new Promise(() => {}))
		const { sut, dialog } = board()
		await sut.show({ dates: emptyDates(30), hideAway: false, lineup })

		void sut.open({ kind: 'push', from: document.body })
		await new Promise((done) => setTimeout(done))

		expect(dialog.open).toHaveBeenCalledWith('push', document.body, null)
	})

	// @spec components/infrastructure/fan/web/global/quest-ticket "Allowed but not registered"
	it('says that registering failed and stamps nothing', async () => {
		push.accept.mockResolvedValue('failed')
		const { sut, dialog } = board()

		await sut.act('push')

		expect(dialog.notice).toBe('failed')
		expect(dialog.finish).not.toHaveBeenCalled()
	})

	it('says nothing when the session ended while the browser asked', async () => {
		push.accept.mockResolvedValue('ended')
		const { sut, dialog } = board()

		await sut.act('push')

		expect(dialog.notice).toBeNull()
		expect(dialog.finish).not.toHaveBeenCalled()
	})

	it('places the push ticket in order from the start once the browser is known unregistered', async () => {
		push.isAllowed = true
		push.isKnownUnregistered = true
		const { sut } = board()

		await sut.show({ dates: emptyDates(30), hideAway: false, lineup })

		expect(topToBottom(sut)).toEqual(['follow', 'push', 'journey'])
		push.isAllowed = false
		push.isKnownUnregistered = false
	})

	it('places no push ticket when the backend could not be asked', async () => {
		push.isAllowed = true
		push.pushState.mockResolvedValue('unknown')
		const { sut } = board()
		await sut.show({ dates: emptyDates(30), hideAway: false, lineup })

		await sut.refresh()

		expect(shown(sut)).not.toContain('push')
		push.isAllowed = false
	})

	it('keeps a registration made while an older push read was in flight', async () => {
		let answer: (state: string) => void = () => {}
		push.pushState.mockReturnValue(
			new Promise((done) => {
				answer = done
			}),
		)
		push.accept.mockResolvedValue('granted')
		const { sut } = board()
		await sut.show({ dates: emptyDates(30), hideAway: false, lineup })
		const reading = sut.refresh()

		await sut.act('push')
		answer('offerable')
		await reading

		expect(shown(sut)).not.toContain('push')
	})

	// @spec components/infrastructure/fan/web/global/quest-ticket "A Quest of higher priority opens later"
	it('stands the tickets in priority order when the Timetable opens again', async () => {
		const first = board()
		await first.sut.show({ dates: emptyDates(30), hideAway: false, lineup })
		expect(topToBottom(first.sut)).toEqual(['follow', 'push', 'journey'])

		pwa.isOfferedInstalling = true
		const back = board()
		await back.sut.show({ dates: emptyDates(30), hideAway: false, lineup })

		expect(topToBottom(back.sut)).toEqual(['follow', 'install', 'push'])
		pwa.isOfferedInstalling = false
	})

	// @spec components/infrastructure/fan/web/global/quest-ticket "Sign-up stands above hype"
	it('stands sign-up above hype that had its place before sign-up was open', async () => {
		follows.followedCount = 5
		push.canReceivePush = false
		const none = { lineupCount: 0, candidateCount: 0 }
		// An opening with hype and share-tier-list alone.
		const first = board()
		await first.sut.show({
			dates: emptyDates(30),
			hideAway: false,
			lineup: none,
		})
		expect(topToBottom(first.sut)).toEqual(['hype', 'share-tier-list'])

		// As a guest, sign-up is open too.
		auth.isAuthenticated = false
		const back = board()
		await back.sut.show({
			dates: emptyDates(30),
			hideAway: false,
			lineup: none,
		})

		expect(topToBottom(back.sut)).toEqual([
			'sign-up',
			'hype',
			'share-tier-list',
		])
		push.canReceivePush = true
	})

	// @spec components/infrastructure/fan/web/global/quest-ticket "After a completed Quest"
	it('puts the replacement in the torn place, and back in priority order on return', async () => {
		auth.isAuthenticated = false
		push.canReceivePush = false
		const first = board()
		await first.sut.show({ dates: emptyDates(30), hideAway: false, lineup })
		expect(topToBottom(first.sut)).toEqual(['follow', 'sign-up', 'hype'])
		await first.sut.open({ kind: 'follow', from: document.body })

		follows.followedCount = 5
		const torn = board()
		await torn.sut.show({ dates: emptyDates(30), hideAway: false, lineup })
		await new Promise((done) => setTimeout(done))
		expect(torn.dialog.finish).toHaveBeenCalledTimes(1)
		torn.dialog.isOpen = false
		await torn.sut.closed('follow')
		expect(topToBottom(torn.sut)).toEqual([
			'share-tier-list',
			'sign-up',
			'hype',
		])

		const back = board()
		await back.sut.show({ dates: emptyDates(30), hideAway: false, lineup })

		expect(topToBottom(back.sut)).toEqual([
			'sign-up',
			'hype',
			'share-tier-list',
		])
		push.canReceivePush = true
	})

	// @spec components/infrastructure/fan/web/global/quest-ticket "Followed the fifth artist"
	// @spec components/infrastructure/fan/web/global/quest-ticket "Plays once"
	it('stamps an opened Quest once when it is done', async () => {
		const first = board()
		await first.sut.refresh()
		await first.sut.show({ dates: emptyDates(30), hideAway: false, lineup })
		await first.sut.open({ kind: 'follow', from: document.body })

		follows.followedCount = 5
		const back = board()
		await back.sut.refresh()
		await back.sut.show({ dates: emptyDates(30), hideAway: false, lineup })
		await new Promise((done) => setTimeout(done))

		expect(back.dialog.finish).toHaveBeenCalledTimes(1)

		await back.sut.closed('follow')
		const again = board()
		await again.sut.refresh()
		await again.sut.show({ dates: emptyDates(30), hideAway: false, lineup })

		expect(again.dialog.finish).not.toHaveBeenCalled()
		expect(shown(again.sut)).not.toContain('follow')
	})

	// @spec components/infrastructure/fan/web/global/quest-ticket "Back without doing it"
	it('stamps nothing when the fan comes back without doing it', async () => {
		const first = board()
		await first.sut.refresh()
		await first.sut.show({ dates: emptyDates(30), hideAway: false, lineup })
		await first.sut.open({ kind: 'follow', from: document.body })
		const rows = JSON.stringify(first.sut.rows)

		const back = board()
		await back.sut.refresh()
		await back.sut.show({ dates: emptyDates(30), hideAway: false, lineup })

		expect(back.dialog.finish).not.toHaveBeenCalled()
		expect(shown(back.sut)).toContain('follow')
		expect(JSON.stringify(back.sut.rows)).toBe(
			rows.replace('"lifted":true', '"lifted":false'),
		)
	})

	// @spec components/infrastructure/fan/web/global/quest-ticket "Declined, then done elsewhere"
	it('does not stamp or bring back a declined Quest done elsewhere', async () => {
		const first = board()
		await first.sut.refresh()
		await first.sut.show({ dates: emptyDates(30), hideAway: false, lineup })
		await first.sut.open({ kind: 'hype', from: document.body })
		first.sut.decline('hype')
		await first.sut.closed('hype')

		follows.fanHasSetHype = true
		const back = board()
		await back.sut.refresh()
		await back.sut.show({ dates: emptyDates(30), hideAway: false, lineup })

		expect(back.dialog.finish).not.toHaveBeenCalled()
		expect(shown(back.sut)).not.toContain('hype')
	})

	// @spec components/infrastructure/fan/web/global/quest-ticket "Installed from Settings"
	it('drops a Quest done without its ticket, with no stamp', async () => {
		follows.followedCount = 5
		const { sut, dialog } = board()
		await sut.refresh()
		await sut.show({ dates: emptyDates(30), hideAway: false, lineup })

		expect(shown(sut)).not.toContain('follow')
		expect(dialog.finish).not.toHaveBeenCalled()
	})

	describe('a completed Quest is reported once', () => {
		/** The fan opens the Timetable, as after a navigation or a new start. */
		async function visit() {
			const { sut } = board()
			await sut.refresh()
			await sut.show({ dates: emptyDates(30), hideAway: false, lineup })
			return sut
		}
		const completed = () =>
			analytics.capture.mock.calls
				.filter(([name]) => name === 'quest.completed')
				.map(([, props]) => props)
		/** What the real store does when the app starts again in the same browser. */
		const nextDay = () => sessionStorage.clear()

		// @spec components/infrastructure/fan/web/global/quest-ticket "Done from its ticket"
		it('names a Quest done after its ticket was opened', async () => {
			follows.followedCount = 5
			const first = await visit()
			await first.open({ kind: 'hype', from: document.body })

			follows.fanHasSetHype = true
			await visit()

			expect(completed()).toEqual([{ quest: 'hype', ticket_opened: true }])
		})

		// @spec components/infrastructure/fan/web/global/quest-ticket "Done without its ticket"
		// @spec components/infrastructure/fan/web/global/quest-ticket "Seen again"
		it('names a Quest done without its ticket, and only the first time', async () => {
			await visit()
			follows.followedCount = 5
			await visit()
			await visit()

			// Undone and done again is not a second completion.
			follows.followedCount = 4
			await visit()
			follows.followedCount = 5
			await visit()

			expect(completed()).toEqual([{ quest: 'follow', ticket_opened: false }])
		})

		// @spec components/infrastructure/fan/web/global/quest-ticket "Done in a later session"
		it('remembers the opened ticket until the next session', async () => {
			pwa.isOfferedInstalling = true
			const first = await visit()
			await first.open({ kind: 'install', from: document.body })

			nextDay()
			pwa.isOfferedInstalling = false
			pwa.isInstalled = true
			await visit()

			expect(completed()).toEqual([{ quest: 'install', ticket_opened: true }])
		})

		// @spec components/infrastructure/fan/web/global/quest-ticket "Already done on a new device"
		it('reports nothing that was done before the first look', async () => {
			push.pushState.mockResolvedValue('on')
			journeys.journeyMap = new Map([['c1', 'tracking']])
			follows.fanHasSetHype = true

			await visit()
			await visit()

			expect(completed()).toEqual([])
		})

		it('does not take an allowed browser for a registered one before the read', async () => {
			push.isAllowed = true
			push.pushState.mockReturnValue(new Promise(() => {}))
			const { sut } = board()
			void sut.refresh()
			await sut.show({ dates: emptyDates(30), hideAway: false, lineup })

			push.pushState.mockResolvedValue('offerable')
			await visit()
			expect(completed()).toEqual([])

			push.pushState.mockResolvedValue('on')
			await visit()
			expect(completed()).toEqual([{ quest: 'push', ticket_opened: false }])
		})

		/** A guest who follows no artist sees the Timetable. */
		async function visitAsGuest() {
			auth.isAuthenticated = false
			follows.followedCount = 0
			await visit()
		}

		function signIn(ea: IEventAggregator, isNewAccount: boolean) {
			auth.isAuthenticated = true
			ea.publish(new UserLoaded('user-1', isNewAccount))
		}

		// @spec components/infrastructure/fan/web/global/quest-ticket "Guest signs up"
		it('reports only the sign-up of a new account', async () => {
			const { container } = board()
			container.get(IQuestStore)
			await visitAsGuest()

			signIn(container.get(IEventAggregator), true)
			follows.followedCount = 5
			await visit()

			expect(completed()).toEqual([{ quest: 'sign_up', ticket_opened: false }])
		})

		// @spec components/infrastructure/fan/web/global/quest-ticket "Returning fan signs in on a new device"
		it('reports nothing of an existing account the guest signs in to', async () => {
			const { container } = board()
			container.get(IQuestStore)
			await visitAsGuest()

			signIn(container.get(IEventAggregator), false)
			follows.followedCount = 20
			follows.fanHasSetHype = true
			await visit()

			expect(completed()).toEqual([])
		})

		// @spec components/infrastructure/fan/web/global/quest-ticket "Signing out and in again"
		it('reports nothing after a sign-out and a sign-in', async () => {
			const { container } = board()
			container.get(IQuestStore)
			await visit()

			container.get(IEventAggregator).publish(new SignedOut('signed_out'))
			await visitAsGuest()
			signIn(container.get(IEventAggregator), false)
			follows.followedCount = 4
			await visit()

			expect(completed()).toEqual([])
		})

		// @spec components/infrastructure/fan/web/global/quest-ticket "Sign-up before the first Timetable"
		it('reports no sign-up of a guest who never saw the Timetable', async () => {
			const { container } = board()
			container.get(IQuestStore)

			signIn(container.get(IEventAggregator), true)
			await visit()

			expect(completed()).toEqual([])
		})

		it("waits until the guest's follows are in the account", async () => {
			follows.followedCount = 2
			follows.guestFollows = [{}, {}, {}, {}, {}]
			await visit()

			follows.followedCount = 5
			follows.guestFollows = []
			await visit()

			expect(completed()).toEqual([])
		})
	})

	// @spec components/infrastructure/fan/web/global/quest-ticket "Next in line"
	it('puts the next Quest where the torn ticket was', async () => {
		const { sut } = board()
		await sut.refresh()
		await sut.show({ dates: emptyDates(30), hideAway: false, lineup })
		await sut.open({ kind: 'follow', from: document.body })

		follows.followedCount = 5
		await sut.place()
		await sut.closed('follow')

		const next = Object.values(sut.rows)
			.flatMap((lanes) => Object.values(lanes).flat())
			.find((slot) => slot.arrival === 'next')
		expect(next?.kind).toBe('hype')
	})

	// @spec components/infrastructure/fan/web/global/quest-ticket "Next in line"
	it("builds the replacement's date, and none when no Quest is left to seat", async () => {
		const { sut, dialog } = board()
		sut.includeDate = vi.fn()
		await sut.refresh()
		await sut.show({ dates: emptyDates(30), hideAway: false, lineup })
		await sut.open({ kind: 'follow', from: document.body })
		follows.followedCount = 5
		await sut.place()
		dialog.isOpen = false
		await sut.closed('follow')
		const date = Object.keys(sut.rows).find((key) =>
			Object.values(sut.rows[key]).some((s) => s[0].kind === 'hype'),
		)
		expect(sut.includeDate).toHaveBeenCalledWith(date)

		sut.decline('share-tier-list')
		sut.decline('share-lineup')
		await sut.open({ kind: 'hype', from: document.body })
		follows.fanHasSetHype = true
		await sut.place()
		dialog.isOpen = false
		await sut.closed('hype')

		expect(sut.includeDate).toHaveBeenCalledTimes(1)
	})

	// @spec components/infrastructure/fan/web/global/quest-ticket "Declined ticket"
	it('reports shown, opened and declined, each naming the Quest', async () => {
		const { sut } = board()

		sut.onShown('install')
		sut.onShown('install')
		await sut.open({ kind: 'install', from: document.body })
		sut.decline('install')

		expect(analytics.capture.mock.calls).toEqual([
			['quest.ticket.shown', { quest: 'install' }],
			['quest.ticket.opened', { quest: 'install' }],
			['quest.ticket.declined', { quest: 'install' }],
		])
	})

	it('gives a Quest stamped as another ticket closes its own next ticket', async () => {
		const { sut, dialog, prompts } = board()
		sut.start()
		await sut.refresh()
		await sut.show({ dates: emptyDates(30), hideAway: false, lineup })
		await sut.open({ kind: 'hype', from: document.body })
		dialog.isOpen = false
		await sut.open({ kind: 'follow', from: document.body })
		// hype is done while follow's ticket is open: it waits its turn.
		follows.fanHasSetHype = true
		await sut.place()
		expect(dialog.finish).not.toHaveBeenCalled()

		// As the dialog does on closing: the prompts tell of the close first,
		// which starts hype's stamp, and only then is follow's close reported.
		dialog.isOpen = false
		prompts.notify()
		await sut.closed('follow')
		expect(dialog.finish).toHaveBeenCalledTimes(1)
		dialog.isOpen = false
		await sut.closed('hype')

		const next = Object.values(sut.rows)
			.flatMap((lanes) => Object.values(lanes).flat())
			.find((slot) => slot.arrival === 'next')
		expect(next).toBeDefined()
	})

	it('keeps the other tickets in place on an empty Timetable, and puts the next one in the freed lane', async () => {
		const { sut, dialog } = board()
		await sut.refresh()
		await sut.show({ dates: [], hideAway: false, lineup })
		const laneOf = (kind: QuestKind): string | undefined =>
			Object.entries(sut.rows[''] ?? {}).find(
				([, slots]) => slots[0].kind === kind,
			)?.[0]
		const before = {
			follow: laneOf('follow'),
			push: laneOf('push'),
			journey: laneOf('journey'),
		}
		await sut.open({ kind: 'follow', from: document.body })

		follows.followedCount = 5
		await sut.place()
		dialog.isOpen = false
		await sut.closed('follow')

		expect(laneOf('push')).toBe(before.push)
		expect(laneOf('journey')).toBe(before.journey)
		expect(laneOf('hype')).toBe(before.follow)
		expect(sut.rows[''][before.follow as 'home']?.[0].arrival).toBe('next')
	})

	// The template reads every date and lane, and observing an empty one leaves
	// it on `rows` as `undefined`.
	it('opens a ticket after the screen has read dates and lanes without one', async () => {
		const { sut, dialog } = board()
		await sut.refresh()
		await sut.show({ dates: emptyDates(30), hideAway: false, lineup })
		Object.assign(sut.rows, { '2027-03-01': undefined })
		for (const lanes of Object.values(sut.rows).filter(Boolean)) {
			for (const lane of ['home', 'near', 'away'] as const) {
				lanes[lane] = lanes[lane] ?? undefined
			}
		}

		await sut.open({ kind: 'follow', from: document.body })
		follows.followedCount = 5
		dialog.kind = 'follow'
		await sut.place()
		await sut.closed('follow')

		expect(dialog.open).toHaveBeenCalled()
	})

	// @spec components/infrastructure/fan/web/global/quest-ticket "Allowed but not registered"
	it('stamps no push ticket before the subscription is read', async () => {
		const first = board()
		await first.sut.show({ dates: emptyDates(30), hideAway: false, lineup })
		await first.sut.open({ kind: 'push', from: document.body })

		push.isAllowed = true
		push.pushState.mockReturnValue(new Promise(() => {}))
		const back = board()
		void back.sut.refresh()
		await back.sut.show({ dates: emptyDates(30), hideAway: false, lineup })

		expect(back.dialog.finish).not.toHaveBeenCalled()
		expect(shown(back.sut)).toContain('push')
		push.isAllowed = false
	})

	it('announces the end once when two Quests are stamped in a row', async () => {
		const first = board()
		await first.sut.show({ dates: emptyDates(30), hideAway: false, lineup })
		await first.sut.open({ kind: 'follow', from: document.body })
		first.dialog.isOpen = false
		await first.sut.open({ kind: 'hype', from: document.body })

		follows.followedCount = 5
		follows.fanHasSetHype = true
		const back = board()
		let closing: Promise<void> = Promise.resolve()
		const published = vi.spyOn(events, 'publish')
		back.dialog.finish = vi.fn(async () => {
			const kind = back.dialog.kind as QuestKind
			// A stamp takes time, as the real one does.
			await new Promise((done) => setTimeout(done, 5))
			back.dialog.isOpen = false
			closing = back.sut.closed(kind)
			await closing
		})
		for (const kind of [
			'share-lineup',
			'push',
			'journey',
			'share-tier-list',
		] as const)
			back.sut.decline(kind)
		await back.sut.show({ dates: emptyDates(30), hideAway: false, lineup })
		await vi.waitFor(() => expect(back.dialog.finish).toHaveBeenCalledTimes(2))
		await closing
		await new Promise((done) => setTimeout(done, 20))

		expect(published).toHaveBeenCalledTimes(1)
	})

	// @spec components/infrastructure/fan/web/global/quest-ticket "Reduced motion"
	it('jumps to the next ticket when the animation setting is off', async () => {
		const scrolled = vi.fn()
		const lane = document.createElement('li')
		lane.className = 'lane'
		lane.innerHTML =
			'<button data-testid="quest-ticket" data-quest="hype"></button>'
		lane.scrollIntoView = scrolled
		document.body.append(lane)
		animation.enabled = false
		const { sut } = board()
		await sut.show({ dates: emptyDates(30), hideAway: false, lineup })
		await sut.open({ kind: 'follow', from: document.body })

		follows.followedCount = 5
		await sut.place()
		await sut.closed('follow')

		expect(scrolled).toHaveBeenCalledWith({
			block: 'nearest',
			behavior: 'auto',
		})
		animation.enabled = true
		lane.remove()
	})

	it('keeps a done Quest to be stamped when its ticket fails to open', async () => {
		const first = board()
		await first.sut.show({ dates: emptyDates(30), hideAway: false, lineup })
		await first.sut.open({ kind: 'follow', from: document.body })
		follows.followedCount = 5
		const back = board()
		back.dialog.open.mockRejectedValueOnce(new Error('chunk not found'))

		await back.sut.show({ dates: emptyDates(30), hideAway: false, lineup })
		await new Promise((done) => setTimeout(done))
		expect(back.dialog.finish).not.toHaveBeenCalled()

		await back.sut.place()
		await new Promise((done) => setTimeout(done))
		expect(back.dialog.finish).toHaveBeenCalledTimes(1)
	})

	it('opens one ticket when a second is pressed while the first rises', async () => {
		const { sut, dialog } = board()
		await sut.show({ dates: emptyDates(30), hideAway: false, lineup })
		dialog.open.mockImplementationOnce(() => new Promise(() => {}))

		void sut.open({ kind: 'follow', from: document.body })
		await sut.open({ kind: 'hype', from: document.body })

		expect(dialog.open).toHaveBeenCalledTimes(1)
	})

	it("signs up in the app's language", async () => {
		const { sut } = board()

		await sut.act('sign-up')

		expect(auth.signUp).toHaveBeenCalledWith(
			expect.objectContaining({ uiLocales: 'en' }),
		)
	})

	it('does not count a ticket that failed to open as opened', async () => {
		const { sut, dialog } = board()
		await sut.show({ dates: emptyDates(30), hideAway: false, lineup })
		dialog.open.mockRejectedValueOnce(new Error('chunk not found'))

		await sut.open({ kind: 'follow', from: document.body })

		expect(sessionStorage.getItem('quest.opened')).toBe('[]')
		expect(analytics.capture).not.toHaveBeenCalledWith(
			'quest.ticket.opened',
			expect.anything(),
		)
	})

	it('keeps the ticket in its lane when its Quest is done while it rises', async () => {
		const { sut, dialog } = board()
		await sut.show({ dates: emptyDates(30), hideAway: false, lineup })
		dialog.open.mockImplementationOnce(() => new Promise(() => {}))
		void sut.open({ kind: 'follow', from: document.body })

		follows.followedCount = 5
		await sut.place()

		expect(shown(sut)).toContain('follow')
	})

	it('stamps a Quest done while a ticket that closed on its way up rose', async () => {
		const first = board()
		await first.sut.show({ dates: emptyDates(30), hideAway: false, lineup })
		await first.sut.open({ kind: 'follow', from: document.body })
		const { sut, dialog } = board()
		await sut.show({ dates: emptyDates(30), hideAway: false, lineup })
		let closedOnTheWay = (): void => {}
		dialog.open.mockImplementationOnce(
			() =>
				new Promise<void>((done) => {
					closedOnTheWay = done
				}),
		)
		const pressed = sut.open({ kind: 'hype', from: document.body })
		follows.followedCount = 5
		await sut.place()

		closedOnTheWay()
		await pressed

		expect(dialog.finish).toHaveBeenCalledTimes(1)
	})
})

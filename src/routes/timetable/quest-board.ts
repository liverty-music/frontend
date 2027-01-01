import { I18N } from '@aurelia/i18n'
import { IRouter } from '@aurelia/router'
import { tasksSettled } from '@aurelia/runtime'
import { IEventAggregator, ILogger, observable, resolve } from 'aurelia'

import { Snack } from '../../../shared/ui/snack-bar/snack'
import type { QuestTicketDialog } from '../../components/quest-ticket-dialog/quest-ticket-dialog'
import type {
	QuestPress,
	TicketArrival,
} from '../../components/quest-ticket/quest-ticket'
import type { DateGroup } from '../../entities/concert'
import {
	isQuestDone,
	pendingQuests,
	QUEST_KINDS,
	type QuestFacts,
	type QuestKind,
} from '../../entities/quest'
import {
	type DateLanes,
	type Lane,
	LANES,
	MAX_TICKETS,
	replacementSeat,
	type Seat,
	seatQuests,
} from '../../entities/quest-seats'
import { IAnalyticsService } from '../../lib/analytics/analytics-service'
import { pathOf } from '../../route-specs'
import { type AnalyticsQuest, Events } from '../../services/analytics-events'
import { IAnimationPreference } from '../../services/animation-preference'
import { IAuthService } from '../../services/auth-service'
import { IBottomSheetTracker } from '../../services/bottom-sheet-tracker'
import { IFollowStore } from '../../services/follow-store'
import { INotificationPromptService } from '../../services/notification-prompt-service'
import { IPromptCoordinator } from '../../services/prompt-coordinator'
import { IPwaInstallService } from '../../services/pwa-install-service'
import { IQuestStore } from '../../services/quest-store'
import { ITicketJourneyStore } from '../../services/ticket-journey-store'
import { currentLanguage } from '../../util/change-locale'

export interface TicketSlot {
	kind: QuestKind
	arrival: TicketArrival
	/** The opened ticket stands in for this one. */
	lifted: boolean
}

/**
 * The tickets by date and lane; each lane holds none or one, as a list so that a
 * replacement is a new ticket. The date '' is the row of an empty Timetable.
 */
export type TicketRows = Record<string, Partial<Record<Lane, TicketSlot[]>>>

/** What the screen shows that the tickets are placed on. */
export interface QuestScreen {
	/** Null while no ticket may be shown: loading, filtered, or not yet due. */
	dates: readonly DateGroup[] | null
	hideAway: boolean
	/** Counted from the same concerts the screen shows. */
	lineup: LineupCounts
}

/** The concerts the lineup Quests are read from. */
export interface LineupCounts {
	lineupCount: number
	/** Concerts the ticket-tearing pick screen offers. */
	candidateCount: number
}

function lanesOf(group: DateGroup, hideAway: boolean): DateLanes {
	const held: Record<Lane, unknown[]> = {
		home: group.home,
		near: group.nearby,
		away: group.away,
	}
	return {
		dateKey: group.dateKey,
		empty: LANES.filter(
			(lane) => held[lane].length === 0 && !(hideAway && lane === 'away'),
		),
	}
}

/**
 * The quest tickets of one visit of the Timetable (OpenSpec
 * `global/quest-ticket`): which are shown and where, what the opened one does,
 * and when a done Quest is stamped. The screen tells it what it shows and draws
 * `rows`.
 */
export class QuestBoard {
	@observable public rows: TicketRows = {}
	/** The opened ticket, set by the screen's template. */
	public dialog?: QuestTicketDialog
	/** Starts sharing the upcoming concerts, as the screen does it. */
	public shareLineup: () => Promise<void> = async () => {}
	/** Has the screen build a date that is outside its date window. */
	public includeDate: (dateKey: string) => void = () => {}

	private readonly logger = resolve(ILogger).scopeTo('QuestBoard')
	private readonly animation = resolve(IAnimationPreference)
	private readonly store = resolve(IQuestStore)
	private readonly auth = resolve(IAuthService)
	private readonly follows = resolve(IFollowStore)
	private readonly journeys = resolve(ITicketJourneyStore)
	private readonly pwa = resolve(IPwaInstallService)
	private readonly push = resolve(INotificationPromptService)
	private readonly sheets = resolve(IBottomSheetTracker)
	private readonly prompts = resolve(IPromptCoordinator)
	private readonly analytics = resolve(IAnalyticsService)
	private readonly router = resolve(IRouter)
	private readonly ea = resolve(IEventAggregator)
	private readonly i18n = resolve(I18N)

	private screen: QuestScreen = {
		dates: null,
		hideAway: false,
		lineup: { lineupCount: 0, candidateCount: 0 },
	}
	/** Whether this browser is registered for push; null until it is read. */
	private pushRegistered: boolean | null = null
	/** The Quest whose stamp is playing. */
	private tearing: QuestKind | null = null
	private lifted: QuestKind | null = null
	/** A ticket is on its way up: no second one starts meanwhile. */
	private opening = false
	/** The screen has gone: nothing opens any more. */
	private stopped = false
	private readonly arrivals = new Map<QuestKind, TicketArrival>()
	private stops: (() => void)[] = []

	/** What the Quests are read from that can change while the screen is up. */
	public get factsKey(): string {
		return [
			this.auth.isAuthenticated,
			this.follows.followedCount,
			this.follows.fanHasSetHype,
			this.journeys.journeyMap.size,
			this.pwa.isInstalled,
			this.pwa.isOfferedInstalling,
			this.store.shared.size,
		].join('|')
	}

	public start(): void {
		const retry = (): void => {
			void this.completeIfDone()
		}
		this.stopped = false
		this.stops = [this.sheets.onChange(retry), this.prompts.onChange(retry)]
	}

	public stop(): void {
		this.stopped = true
		for (const stop of this.stops) stop()
		this.stops = []
	}

	/**
	 * Reads what only the service worker and the backend can say. Nothing waits for it: the
	 * tickets are placed with the rows, and an allowed browser counts as
	 * registered until this says otherwise.
	 */
	public async refresh(): Promise<void> {
		if (!this.auth.isAuthenticated) return
		try {
			const on = (await this.push.pushState()) === 'on'
			// A registration made from the ticket while this read was in flight wins.
			if (this.pushRegistered !== true) this.pushRegistered = on
		} catch (err) {
			this.logger.warn('Could not read the push state', err)
			return
		}
		await this.place()
	}

	/** The screen changed what it shows. */
	public async show(screen: QuestScreen): Promise<void> {
		this.screen = screen
		await this.place()
	}

	/** Something a Quest is read from changed. */
	public async place(): Promise<void> {
		const { dates, hideAway } = this.screen
		// Without the journeys a ticket could offer what is already done.
		if (!this.journeys.known || dates === null) {
			this.rows = {}
			return
		}
		const facts = this.facts()
		const done = this.doneKinds(facts)
		if (this.tearing) done.unshift(this.tearing)
		const kinds = [
			...new Set([
				...done,
				...pendingQuests(facts).filter((k) => !this.store.declined.has(k)),
			]),
		]
		const seats =
			dates.length === 0
				? this.seatInOneRow(kinds, hideAway)
				: seatQuests({
						dates: dates.map((group) => lanesOf(group, hideAway)),
						kinds,
						held: this.store.seats,
						blocked: this.store.declinedSeats,
					})
		this.store.keepSeats(seats)

		const rows: TicketRows = {}
		for (const [kind, { dateKey, lane }] of seats) {
			rows[dateKey] ??= {}
			rows[dateKey][lane] = [
				{
					kind,
					arrival: this.arrivals.get(kind) ?? 'first',
					lifted: this.lifted === kind,
				},
			]
		}
		this.rows = rows
		await tasksSettled()
		// Not awaited: a stamp ends in `closed()`, which places again.
		void this.completeIfDone()
	}

	public onShown(kind: QuestKind): void {
		if (this.store.markShown(kind)) this.report(Events.QuestTicketShown, kind)
	}

	/** A press on a small ticket. */
	public async open({ kind, from }: QuestPress): Promise<void> {
		const dialog = this.dialog
		if (!dialog || dialog.isOpen || this.opening) return
		// Recorded at the press, so the ticket keeps its lane even when its Quest
		// is done while it rises.
		const openedBefore = this.store.opened.has(kind)
		this.store.open(kind)
		const outcome = await this.present(kind, async () => {
			const blocked =
				kind === 'push' && (await this.push.pushState()) === 'settings'
			this.lift(kind)
			await dialog.open(kind, from, blocked ? 'blocked' : null)
		})
		if (outcome === 'failed') {
			// A ticket the fan never saw is not stamped later.
			if (!openedBefore) this.store.forgetOpened(kind)
			return
		}
		this.report(Events.QuestTicketOpened, kind)
		// A stamp that came due while it rose, or while it was closed on the way.
		await this.completeIfDone()
	}

	/** The opened ticket's button. */
	public async act(kind: QuestKind): Promise<void> {
		if (kind === 'push') {
			// Asked at once, so the browser's prompt follows the press.
			const outcome = await this.push.accept({
				source: 'quest_ticket',
				inline: true,
			})
			if (outcome === 'granted') {
				this.pushRegistered = true
				await this.place()
			} else if (this.dialog && outcome !== 'default') {
				this.dialog.notice = outcome === 'denied' ? 'blocked' : 'failed'
			}
			return
		}
		await this.dialog?.settle()
		switch (kind) {
			case 'follow':
				await this.router.load(pathOf('discovery'))
				break
			case 'sign-up':
				await this.auth.signUp({
					returnTo: pathOf('timetable'),
					source: 'quest_ticket',
					uiLocales: currentLanguage(this.i18n),
				})
				break
			case 'install':
				await this.pwa.startInstall('quest_ticket')
				break
			case 'journey':
				await this.router.load(pathOf('timetable-pick'))
				break
			case 'hype':
			case 'share-tier-list':
				await this.router.load(`${pathOf('my-artists')}?view=tier`)
				break
			case 'share-lineup':
				await this.shareLineup()
				break
		}
	}

	/** あとで. */
	public decline(kind: QuestKind): void {
		this.store.decline(kind)
		this.report(Events.QuestTicketDeclined, kind)
	}

	/** The opened ticket has left the screen. */
	public async closed(kind: QuestKind): Promise<void> {
		// The close itself may already have started another Quest's stamp (the
		// prompts tell of it first): that one's state is left alone.
		if (this.lifted === kind) this.lifted = null
		// A ticket closed on its way up was never stamped.
		const torn = this.tearing === kind && !this.opening
		let next: QuestKind | undefined
		if (torn) {
			this.tearing = null
			next = this.seatNext(kind)
		}
		await this.place()
		// A second Quest's stamp has started: its own close says the rest.
		if (this.tearing) return
		if (torn) {
			this.announceEnd()
			if (next) await this.showNext(next)
		}
		this.focusTicket(kind)
	}

	/** Stamps the first Quest that is done and whose ticket the fan opened. */
	private async completeIfDone(): Promise<void> {
		const dialog = this.dialog
		// A stamp waits for what only the server and the browser can say.
		if (
			!dialog ||
			this.stopped ||
			!this.journeys.known ||
			this.tearing ||
			this.opening ||
			this.screen.dates === null
		)
			return
		const [kind] = this.doneKinds(this.facts())
		if (!kind) return
		if (dialog.isOpen) {
			// Another ticket is open: this one waits its turn.
			if (dialog.kind !== kind) return
		} else if (this.isCovered) {
			return
		}
		this.tearing = kind
		if (!dialog.isOpen) {
			const outcome = await this.present(kind, async () => {
				this.lift(kind)
				await dialog.open(kind, this.paperOf(kind), null, false)
			})
			if (outcome !== 'up') {
				this.tearing = null
				// Closed on the way up: the stamp is still due.
				if (outcome === 'closed') void this.completeIfDone()
				return
			}
		}
		// Forgotten only now, so a ticket that did not open is stamped later.
		this.store.forgetOpened(kind)
		this.report(Events.QuestCompleted, kind)
		await dialog.finish()
	}

	/** Runs an opening and tells how it ended. */
	private async present(
		kind: QuestKind,
		open: () => Promise<void>,
	): Promise<'up' | 'closed' | 'failed'> {
		this.opening = true
		try {
			await open()
			return this.dialog?.kind === kind ? 'up' : 'closed'
		} catch (err) {
			// The ticket's art is loaded on demand and can fail to arrive.
			this.logger.warn('Could not open the quest ticket', err)
			this.lifted = null
			for (const slot of this.slots()) slot.lifted = false
			return 'failed'
		} finally {
			this.opening = false
		}
	}

	private get isCovered(): boolean {
		return (
			this.sheets.openCount > 0 ||
			this.prompts.isHomeAreaPromptOpen ||
			this.prompts.isCelebrationOpen ||
			document.querySelector('dialog[open]') !== null
		)
	}

	private facts(): QuestFacts {
		return {
			isAuthenticated: this.auth.isAuthenticated,
			followedCount: this.follows.followedCount,
			isOfferedInstalling: this.pwa.isOfferedInstalling,
			isInstalled: this.pwa.isInstalled,
			canReceivePush: this.push.canReceivePush,
			// Before the read an allowed browser counts as registered, except for
			// an opened push ticket: a stamp waits for the answer.
			isPushOn:
				this.pushRegistered ??
				(this.push.isAllowed && !this.store.opened.has('push')),
			journeyCount: this.journeys.journeyMap.size,
			journeyCandidateCount: this.screen.lineup.candidateCount,
			fanHasSetHype: this.follows.fanHasSetHype,
			lineupCount: this.screen.lineup.lineupCount,
			lineupCandidateCount: this.screen.lineup.candidateCount,
			hasSharedTierList: this.store.shared.has('share-tier-list'),
			hasSharedLineup: this.store.shared.has('share-lineup'),
		}
	}

	/** Done, opened by the fan and not declined: waiting to be stamped. */
	private doneKinds(facts: QuestFacts): QuestKind[] {
		return QUEST_KINDS.filter(
			(kind) =>
				this.store.opened.has(kind) &&
				!this.store.declined.has(kind) &&
				isQuestDone(kind, facts),
		)
	}

	/** An empty Timetable: one row of the three lanes. */
	private seatInOneRow(
		kinds: readonly QuestKind[],
		hideAway: boolean,
	): Map<QuestKind, Seat> {
		const taken = new Set(
			this.store.declinedSeats.filter((s) => !s.dateKey).map((s) => s.lane),
		)
		const free = new Set(
			LANES.filter(
				(lane) => !taken.has(lane) && !(hideAway && lane === 'away'),
			),
		)
		const shown = kinds.slice(0, MAX_TICKETS)
		const seats = new Map<QuestKind, Seat>()
		// Held lanes first, so a ticket never moves to make room for another.
		for (const kind of shown) {
			const seat = this.store.seats.get(kind)
			if (seat && !seat.dateKey && free.delete(seat.lane)) seats.set(kind, seat)
		}
		for (const kind of shown) {
			const [lane] = free
			if (seats.has(kind) || !lane) continue
			free.delete(lane)
			seats.set(kind, { dateKey: '', lane })
		}
		return seats
	}

	/** The next Quest takes the place the torn ticket left. */
	private seatNext(torn: QuestKind): QuestKind | undefined {
		const { dates, hideAway } = this.screen
		const freed = this.store.seats.get(torn)
		if (!dates || !freed) return
		const shown = new Set(this.slots().map((slot) => slot.kind))
		const next = pendingQuests(this.facts()).find(
			(k) => !shown.has(k) && !this.store.declined.has(k),
		)
		if (!next) return
		// An empty Timetable has one row: the freed lane is the only place.
		const seat =
			dates.length === 0
				? freed
				: replacementSeat(
						dates.map((group) => lanesOf(group, hideAway)),
						freed,
						[...shown]
							.filter((k) => k !== torn)
							.flatMap((k) => this.store.seats.get(k) ?? []),
						this.store.declinedSeats,
					)
		if (!seat) return
		this.arrivals.set(next, 'next')
		this.store.keepSeats(new Map([[next, seat]]))
		return next
	}

	/** Brings the replacement ticket's lane into view, so the fan sees it arrive. */
	private async showNext(next: QuestKind): Promise<void> {
		const dateKey = this.store.seats.get(next)?.dateKey
		if (dateKey) {
			this.includeDate(dateKey)
			await tasksSettled()
		}
		const lane = this.ticketOf(next)?.closest('.lane')
		lane?.scrollIntoView({
			block: 'nearest',
			behavior:
				!this.animation.enabled || this.animation.reducedMotion
					? 'auto'
					: 'smooth',
		})
	}

	private announceEnd(): void {
		const left = pendingQuests(this.facts())
		if (left.some((k) => !this.store.declined.has(k))) return
		this.ea.publish(
			new Snack(
				this.i18n.tr(left.length > 0 ? 'quest.someLater' : 'quest.allDone'),
			),
		)
	}

	private lift(kind: QuestKind): void {
		this.lifted = kind
		for (const slot of this.slots()) slot.lifted = slot.kind === kind
	}

	/** Every ticket of `rows`. */
	private slots(): TicketSlot[] {
		// A date or a lane the screen has read and that holds none is there as
		// `undefined`: observing it adds the property.
		return Object.values(this.rows).flatMap((lanes) =>
			Object.values(lanes ?? {}).flatMap((slots) => slots ?? []),
		)
	}

	private ticketOf(kind: QuestKind): HTMLElement | null {
		return document.querySelector(
			`[data-testid="quest-ticket"][data-quest="${kind}"]`,
		)
	}

	private paperOf(kind: QuestKind): HTMLElement | null {
		return this.ticketOf(kind)?.querySelector('.spin') ?? null
	}

	/** Focus goes back to the ticket, or to the next one, or to the list. */
	private focusTicket(kind: QuestKind): void {
		// A ticket that has not shown yet is inert and takes no focus.
		const shown = '[data-testid="quest-ticket"]:not([inert])'
		const target =
			document.querySelector<HTMLElement>(`${shown}[data-quest="${kind}"]`) ??
			document.querySelector<HTMLElement>(shown) ??
			document.querySelector<HTMLElement>('[data-testid="concert-scroll"]')
		target?.focus({ preventScroll: true })
	}

	private report(
		event:
			| typeof Events.QuestTicketShown
			| typeof Events.QuestTicketOpened
			| typeof Events.QuestTicketDeclined
			| typeof Events.QuestCompleted,
		kind: QuestKind,
	): void {
		this.analytics.capture(event, {
			quest: kind.replaceAll('-', '_') as AnalyticsQuest,
		})
	}
}

import { I18N } from '@aurelia/i18n'
import { IRouter } from '@aurelia/router'
import { ILogger, INode, resolve } from 'aurelia'

import type { TearTicket } from '../../components/tear-ticket/tear-ticket'
import type { DateGroup } from '../../entities/concert'
import type { Hype } from '../../entities/follow'
import {
	Events,
	IAnalyticsService,
} from '../../lib/analytics/analytics-service'
import { shareAddress } from '../../lib/share/share-address'
import { IShareDevice } from '../../lib/share/share-device'
import { shareFile } from '../../lib/share/share-file'
import { pathOf } from '../../route-specs'
import type { ShareImagesOutcome } from '../../services/analytics-events'
import { IAudioEngine } from '../../services/audio-engine'
import { IConcertStore } from '../../services/concert-store'
import { IFollowStore } from '../../services/follow-store'
import { IHapticService } from '../../services/haptic-service'
import { ITicketJourneyStore } from '../../services/ticket-journey-store'
import { IUserStore } from '../../services/user-store'
import '../tickets/virtual-ticket/ticket-fonts'
import { type FailureCause, failureCause } from '../../failure/failure-cause'
import { IFailureSnack } from '../../failure/failure-snack'
import { IQuestStore } from '../../services/quest-store'
import { lineupWords } from '../timetable/share/lineup-words'
import {
	lineupYear,
	liveLineup,
	markedConcerts,
	pickCandidates,
	STUB_COUNT,
} from '../timetable/share/live-lineup'
import { type PickFace, pickFace } from './pick-face'

/** A ticket on the stack. A ticket that comes round again is a new entry. */
interface Ticket {
	key: number
	face: PickFace
	/** Its component, set by the template. */
	view?: TearTicket
}

interface Stub {
	face: PickFace
	/** Marked before this screen was opened: it cannot be taken back here. */
	locked: boolean
}

/**
 * Marking concerts by tearing their tickets (timetable "Picking concerts by
 * tearing their tickets"). A tear marks the concert Tracking at once; a ticket
 * thrown away saves nothing and comes round again. At three stubs the fan sees
 * the festival poster of the concerts and can share it.
 */
export class TimetablePickRoute {
	public state: 'loading' | 'ready' | 'failed' = 'loading'
	/** Why the last read failed, for the page error. */
	public cause: FailureCause = 'service'
	public view: 'deck' | 'poster' = 'deck'
	public queue: Ticket[] = []
	public stubs: Stub[] = []
	public muted = false
	/** The poster's address, once it is drawn. */
	public posterUrl = ''
	public posterFailed = false
	/** A ticket is leaving the stack: the next one waits. */
	public busy = false

	private posterFile: File | null = null
	private concertCount = 0
	/** The drawn poster shows a display name. */
	private drawnWithName = false
	private dates: DateGroup[] = []
	private hypes = new Map<string, Hype>()
	/** The tickets torn, as against thrown away, by key. */
	private readonly torn = new Set<number>()
	/** The end of the last ticket's leaving. */
	private exit: Promise<void> = Promise.resolve()
	/** Saves and removals, one after another, so their order holds. */
	private writes: Promise<void> = Promise.resolve()
	private sequence = 0
	private generation = 0
	/** Which poster drawing is the latest: an earlier one is dropped. */
	private drawing = 0
	/** Concerts whose Tracking could not be saved: nothing to remove. */
	private readonly unsaved = new Set<string>()
	private sharing = false
	private detached = false
	private observer: ResizeObserver | null = null

	public readonly i18n = resolve(I18N)
	private readonly host = resolve(INode) as HTMLElement
	private readonly router = resolve(IRouter)
	private readonly concerts = resolve(IConcertStore)
	private readonly follows = resolve(IFollowStore)
	private readonly journeys = resolve(ITicketJourneyStore)
	private readonly audio = resolve(IAudioEngine)
	private readonly haptics = resolve(IHapticService)
	private readonly quests = resolve(IQuestStore)
	private readonly device = resolve(IShareDevice)
	private readonly userStore = resolve(IUserStore)
	private readonly analytics = resolve(IAnalyticsService)
	private readonly failureSnack = resolve(IFailureSnack)
	private readonly logger = resolve(ILogger).scopeTo('TimetablePickRoute')

	public readonly places = Array.from({ length: STUB_COUNT }, (_, i) => i)

	/** The two tickets on the stack, the lower one first. */
	public get deck(): Ticket[] {
		return this.queue.slice(0, 2).reverse()
	}

	/** The newest stubs, as many as there are places. */
	public get shown(): Stub[] {
		return this.stubs.slice(-STUB_COUNT)
	}

	public get headingKey(): string {
		if (this.view === 'poster') return 'timetablePick.done'
		if (this.stubs.length === 0) return 'timetablePick.choose'
		return this.stubs.length < STUB_COUNT
			? 'timetablePick.remaining'
			: 'timetablePick.more'
	}

	public get remaining(): number {
		return Math.max(0, STUB_COUNT - this.stubs.length)
	}

	public attached(): void {
		this.muted = this.audio.muted
		this.audio.prepare()
		this.observer = new ResizeObserver(() => this.fit())
		this.fit()
		const stage = this.host.querySelector('.pick-stage')
		if (stage) this.observer.observe(stage)
		void this.read()
	}

	public detaching(): void {
		this.detached = true
		this.generation++
		this.observer?.disconnect()
		this.observer = null
		this.release()
	}

	public async read(): Promise<void> {
		const generation = ++this.generation
		// A page error stays while it tries again.
		if (this.state !== 'failed') this.state = 'loading'
		try {
			const [groups] = await Promise.all([
				this.concerts.listFollowed(),
				this.journeys.load(),
				this.follows.listFollowed(),
			])
			if (generation !== this.generation) return
			const { follows } = this.follows
			const { journeyMap: journeys } = this.journeys
			this.dates = this.concerts.toDateGroups(groups, follows)
			this.hypes = new Map([...follows].map(([id, f]) => [id, f.hype]))
			const language = this.i18n.getLocale()
			this.stubs = markedConcerts(this.dates, journeys, this.hypes).map(
				(c) => ({ face: pickFace(c, language), locked: true }),
			)
			this.queue = pickCandidates(this.dates, journeys, this.hypes).map((c) =>
				this.ticket(pickFace(c, language)),
			)
			this.state = 'ready'
			if (this.queue.length === 0 && this.stubs.length > 0) this.showPoster()
		} catch (err) {
			if (generation !== this.generation) return
			this.logger.warn('Reading the concerts failed', { error: err })
			this.cause = failureCause(err)
			this.state = 'failed'
		}
	}

	/** Back where the fan came from, so Back does not lead here again. */
	public back(): void {
		const { navigation } = window
		const previous =
			navigation.entries()[(navigation.currentEntry?.index ?? 0) - 1]
		if (
			previous?.url &&
			new URL(previous.url).pathname === `/${pathOf('timetable')}`
		) {
			window.history.back()
			return
		}
		void this.router.load(pathOf('timetable'), { historyStrategy: 'replace' })
	}

	/** A browser lets sound start only inside a tap. */
	public unlockSound(): boolean {
		this.audio.unlock()
		return true
	}

	public toggleSound(): void {
		this.audio.setMuted(!this.audio.muted)
		this.muted = this.audio.muted
	}

	public skipTop(): void {
		this.queue[0]?.view?.toss()
	}

	public tearTop(): void {
		this.queue[0]?.view?.tear()
	}

	public onPerforation(): void {
		this.audio.playPaper('step')
		this.haptics.pulse(7)
	}

	/** Thrown away: nothing is saved, and it comes round again. */
	public onTossed(ticket: Ticket): void {
		this.audio.playPaper('toss')
		this.haptics.pulse(15)
		this.busy = true
		this.queue = [...this.without(ticket), this.ticket(ticket.face)]
	}

	/** The tear is made: save it while the stub flies to its place. */
	public onTorn(ticket: Ticket): void {
		this.audio.playPaper('rip')
		this.haptics.pulse([35, 15, 55])
		if (ticket.view) {
			const place = Math.min(this.stubs.length, STUB_COUNT - 1)
			ticket.view.stubTarget =
				this.host.querySelectorAll('.pick-place')[place] ?? null
		}
		this.busy = true
		this.torn.add(ticket.key)
		this.queue = this.without(ticket)
		const { concertId } = ticket.face
		this.write(
			async () => {
				this.unsaved.delete(concertId)
				try {
					await this.journeys.setStatus(concertId, 'tracking')
				} catch (err) {
					this.unsaved.add(concertId)
					throw err
				}
			},
			() => this.restore(ticket.face),
			'timetablePick.saveFailed',
		)
	}

	/**
	 * The ticket is on its way out. The stack changes again only once it has
	 * gone: rc.2's `repeat.for` fails (AUR0814) on a change made while a row
	 * is still leaving, and its DOM goes in the microtasks after the movement.
	 */
	public onLeaving(
		ticket: Ticket,
		event: CustomEvent<{ done: Promise<void> }>,
	) {
		this.exit = event.detail.done
			.then(() => new Promise<void>((resolve) => setTimeout(resolve, 0)))
			.then(() => this.landed(ticket))
	}

	/** Take back a stub torn on this screen: its ticket is on top again. */
	public putBack(stub: Stub): void {
		if (stub.locked || this.busy) return
		this.restore(stub.face)
		this.audio.playPaper('slide')
		this.write(
			async () => {
				if (this.unsaved.delete(stub.face.concertId)) return
				await this.journeys.delete(stub.face.concertId)
			},
			() => {
				this.queue = this.queue.filter(
					(t) => t.face.concertId !== stub.face.concertId,
				)
				this.stubs = [...this.stubs, stub]
			},
			'timetablePick.removeFailed',
		)
	}

	public showDeck(): void {
		this.view = 'deck'
		this.release()
	}

	public showPoster(): void {
		this.view = 'poster'
		// An earlier failure is not this drawing's; a retry keeps it on the screen.
		this.posterFailed = false
		void this.draw()
	}

	/** Draw the poster of what is saved, before the tap that shares it. */
	public async draw(): Promise<void> {
		this.release()
		const drawing = this.drawing
		try {
			await this.writes
			if (drawing !== this.drawing) return
			const lineup = liveLineup(
				this.dates,
				this.journeys.journeyMap,
				this.hypes,
			)
			const { renderPoster } = await import('../timetable/share/lineup-image')
			const displayName = this.userStore.currentDisplayName ?? undefined
			const blob = await renderPoster({
				lineup,
				displayName,
				text: lineupWords(this.i18n),
			})
			if (drawing !== this.drawing) return
			this.concertCount = lineup.concerts.length
			this.drawnWithName = displayName !== undefined
			this.posterFile = new File([blob], 'liverty-lineup-poster.png', {
				type: 'image/png',
			})
			this.posterUrl = URL.createObjectURL(this.posterFile)
			this.posterFailed = false
			this.analytics.capture(Events.SharePreviewOpened, {
				kind: 'timetable',
				screen: 'timetable_pick',
				item_count: this.concertCount,
			})
			this.audio.playPaper('place')
		} catch (err) {
			this.logger.warn('Drawing the poster failed', { error: err })
			if (drawing !== this.drawing) return
			this.cause = failureCause(err)
			this.posterFailed = true
		}
	}

	public async share(): Promise<void> {
		const file = this.posterFile
		if (!file || this.sharing) return
		this.sharing = true
		this.quests.recordShare('share-lineup')
		const report = (outcome: ShareImagesOutcome): void =>
			this.analytics.capture(Events.TimetableShared, {
				outcome,
				screen: 'timetable_pick',
				concert_count: this.concertCount,
				images: 'poster',
				has_display_name: this.drawnWithName,
			})
		try {
			const outcome = await shareFile(this.device, {
				files: [file],
				text: this.i18n.tr('lineupShare.hashtag', { year: lineupYear() }),
				url: shareAddress(
					window.location.origin,
					`/${pathOf('welcome')}`,
					'timetable',
				),
			})
			report(outcome === 'shared' ? 'completed' : outcome)
		} catch (err) {
			report('failed')
			this.logger.warn('Sharing the poster failed', { error: err })
			this.failureSnack.show('sharePreview.shareFailed', err)
		} finally {
			this.sharing = false
		}
	}

	private landed(ticket: Ticket): void {
		if (this.detached) return
		this.busy = false
		if (!this.torn.delete(ticket.key)) {
			this.audio.playPaper('slide')
			return
		}
		this.stubs = [...this.stubs, { face: ticket.face, locked: false }]
		this.audio.playPaper('place')
		if (this.stubs.length === STUB_COUNT || this.queue.length === 0) {
			this.showPoster()
		}
	}

	private without(ticket: Ticket): Ticket[] {
		return this.queue.filter((other) => other.key !== ticket.key)
	}

	private ticket(face: PickFace): Ticket {
		return { key: ++this.sequence, face }
	}

	/** Put a concert back on top of the stack and out of the stubs. */
	private restore(face: PickFace): void {
		this.queue = [
			this.ticket(face),
			...this.queue.filter((t) => t.face.concertId !== face.concertId),
		]
		this.stubs = this.stubs.filter((s) => s.face.concertId !== face.concertId)
		if (this.view === 'poster') this.showDeck()
	}

	private write(
		save: () => Promise<void>,
		undo: () => void,
		failureKey: string,
	): void {
		this.writes = this.writes.then(async () => {
			try {
				await save()
			} catch (err) {
				this.logger.warn('Saving a Ticket Journey failed', { error: err })
				// The stack is not changed while a ticket is still leaving.
				await this.exit
				undo()
				this.failureSnack.show(failureKey, err)
			}
		})
	}

	/** Scale the ticket, drawn at 320 x 544, to the room the stage has. */
	private fit(): void {
		const stage = this.host.querySelector<HTMLElement>('.pick-stage')
		if (!stage?.clientWidth || !stage.clientHeight) return
		const scale = Math.min(
			stage.clientWidth / 320,
			stage.clientHeight / 544,
			1.125,
		)
		this.host.style.setProperty('--_scale', String(scale))
	}

	private release(): void {
		this.drawing++
		if (this.posterUrl) URL.revokeObjectURL(this.posterUrl)
		this.posterUrl = ''
		this.posterFile = null
	}
}

import { I18N } from '@aurelia/i18n'
import { IRouter } from '@aurelia/router'
import { IEventAggregator, ILogger, INode, resolve } from 'aurelia'
import { Snack } from '../../../shared/ui/snack-bar/snack'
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
import { IAudioEngine } from '../../services/audio-engine'
import { IConcertStore } from '../../services/concert-store'
import { IFollowStore } from '../../services/follow-store'
import { IHapticService } from '../../services/haptic-service'
import { ITicketJourneyStore } from '../../services/ticket-journey-store'
import '../tickets/virtual-ticket/ticket-fonts'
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
	public view: 'deck' | 'poster' = 'deck'
	public queue: Ticket[] = []
	public stubs: Stub[] = []
	public muted = false
	/** The poster's address, once it is drawn. */
	public posterUrl = ''
	public posterFailed = false

	private posterFile: File | null = null
	private concertCount = 0
	private dates: DateGroup[] = []
	private hypes = new Map<string, Hype>()
	/** Saves and removals, one after another, so their order holds. */
	private writes: Promise<void> = Promise.resolve()
	/** Concerts whose save failed while their ticket was still in the air. */
	private readonly failed = new Set<string>()
	private sequence = 0
	private generation = 0
	private sharing = false
	private observer: ResizeObserver | null = null

	public readonly i18n = resolve(I18N)
	private readonly host = resolve(INode) as HTMLElement
	private readonly router = resolve(IRouter)
	private readonly concerts = resolve(IConcertStore)
	private readonly follows = resolve(IFollowStore)
	private readonly journeys = resolve(ITicketJourneyStore)
	private readonly audio = resolve(IAudioEngine)
	private readonly haptics = resolve(IHapticService)
	private readonly device = resolve(IShareDevice)
	private readonly analytics = resolve(IAnalyticsService)
	private readonly ea = resolve(IEventAggregator)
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
		this.generation++
		this.observer?.disconnect()
		this.observer = null
		this.release()
	}

	public async read(): Promise<void> {
		const generation = ++this.generation
		this.state = 'loading'
		try {
			const [journeys, follows, groups] = await Promise.all([
				this.journeys.load(),
				this.follows.getFollowedArtistMap(),
				this.concerts.listFollowed(),
			])
			if (generation !== this.generation) return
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
			this.state = 'failed'
		}
	}

	public back(): Promise<boolean> {
		return Promise.resolve(this.router.load(pathOf('timetable')))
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
		void this.queue[0]?.view?.toss()
	}

	public tearTop(): void {
		void this.queue[0]?.view?.tear()
	}

	public onPerforation(): void {
		this.audio.playPaper('step')
		this.haptics.pulse(7)
	}

	public onTossed(): void {
		this.audio.playPaper('toss')
		this.haptics.pulse(15)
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
		const { concertId } = ticket.face
		this.write(
			() => this.journeys.setStatus(concertId, 'tracking'),
			() => {
				this.failed.add(concertId)
				this.restore(ticket.face)
			},
			'timetablePick.saveFailed',
		)
	}

	public onGone(ticket: Ticket, event: CustomEvent<{ torn: boolean }>): void {
		const rest = this.queue.filter((other) => other.key !== ticket.key)
		if (!event.detail.torn) {
			this.queue = [...rest, this.ticket(ticket.face)]
			this.audio.playPaper('slide')
			return
		}
		// Saving failed already: the ticket stays on the stack.
		if (this.failed.delete(ticket.face.concertId)) {
			this.restore(ticket.face)
			return
		}
		this.queue = rest
		this.stubs = [...this.stubs, { face: ticket.face, locked: false }]
		this.audio.playPaper('place')
		if (this.stubs.length === STUB_COUNT || rest.length === 0) this.showPoster()
	}

	/** Take back a stub torn on this screen: its ticket is on top again. */
	public putBack(stub: Stub): void {
		if (stub.locked) return
		this.restore(stub.face)
		this.audio.playPaper('slide')
		this.write(
			() => this.journeys.delete(stub.face.concertId),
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
		void this.draw()
	}

	/** Draw the poster of what is saved, before the tap that shares it. */
	public async draw(): Promise<void> {
		this.release()
		const generation = this.generation
		try {
			await this.writes
			if (generation !== this.generation || this.view !== 'poster') return
			const lineup = liveLineup(
				this.dates,
				this.journeys.journeyMap,
				this.hypes,
			)
			const { renderPoster } = await import('../timetable/share/lineup-image')
			const blob = await renderPoster({
				lineup,
				text: lineupWords(this.i18n),
			})
			if (generation !== this.generation || this.view !== 'poster') return
			this.concertCount = lineup.concerts.length
			this.posterFile = new File([blob], 'liverty-lineup-poster.png', {
				type: 'image/png',
			})
			this.posterUrl = URL.createObjectURL(this.posterFile)
			this.audio.playPaper('place')
		} catch (err) {
			this.logger.warn('Drawing the poster failed', { error: err })
			this.posterFailed = true
		}
	}

	public async share(): Promise<void> {
		const file = this.posterFile
		if (!file || this.sharing) return
		this.sharing = true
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
			this.analytics.capture(Events.TimetableShared, {
				outcome: outcome === 'shared' ? 'completed' : outcome,
				concert_count: this.concertCount,
				images: 'poster',
			})
		} catch (err) {
			this.logger.warn('Sharing the poster failed', { error: err })
			this.ea.publish(
				new Snack(this.i18n.tr('sharePreview.shareFailed'), 'error'),
			)
		} finally {
			this.sharing = false
		}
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
				undo()
				this.ea.publish(new Snack(this.i18n.tr(failureKey), 'error'))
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
		if (this.posterUrl) URL.revokeObjectURL(this.posterUrl)
		this.posterUrl = ''
		this.posterFile = null
		this.posterFailed = false
	}
}

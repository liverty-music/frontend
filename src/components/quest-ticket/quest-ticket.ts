import { bindable, INode, observable, resolve } from 'aurelia'

import type { QuestKind } from '../../entities/quest'
import { lineupYear } from '../../routes/timetable/share/live-lineup'
import { IAnimationPreference } from '../../services/animation-preference'
import { IAudioEngine } from '../../services/audio-engine'
import { IBottomSheetTracker } from '../../services/bottom-sheet-tracker'
import { IPromptCoordinator } from '../../services/prompt-coordinator'
import {
	questFonts,
	type QuestInks,
	questInks,
	questNumber,
} from './quest-print'

/**
 * How long after a ticket comes into view it enters: at once, or it is still
 * waiting when a scroll has carried it past.
 */
const ENTER_MS = 100
/** A replacement ticket follows the torn one almost at once. */
const NEXT_MS = 80
/** When into its flutter a replacement ticket is heard. */
const NEXT_SOUND_MS = 820
/** The flutter, and the band of light that crosses the ticket after it. */
const FLIGHT_MS = 2150
/** How much of the ticket has to be in view for it to enter. */
const SEEN = 0.1

export type TicketArrival = 'first' | 'next'

export interface QuestPress {
	kind: QuestKind
	/** The paper the opened ticket rises from. */
	from: HTMLElement
}

/**
 * The small quest ticket in an empty lane (OpenSpec
 * `global/quest-ticket`, "What the small ticket shows" and "A ticket flutters
 * in"). Its room is laid out at once; it shows once its face and drawing are
 * here, it is in view and no other surface is over the Timetable.
 */
export class QuestTicket {
	@bindable public kind: QuestKind = 'follow'
	@bindable public arrival: TicketArrival = 'first'
	/** The opened ticket stands in for this one. */
	@bindable public lifted = false

	public art = ''
	@observable public state: 'wait' | 'fly' | 'rest' = 'wait'
	public readonly year = lineupYear()

	private readonly host = resolve(INode) as HTMLElement
	private readonly animation = resolve(IAnimationPreference)
	private readonly audio = resolve(IAudioEngine)
	private readonly sheets = resolve(IBottomSheetTracker)
	private readonly prompts = resolve(IPromptCoordinator)

	private observer: IntersectionObserver | null = null
	private timer: ReturnType<typeof setTimeout> | undefined
	private seen = false
	/** The typefaces are here, or cannot be had. */
	public fontsReady = false
	/** Gone from the screen: what arrives late must not start its entrance. */
	private detached = false
	private soundTimer: ReturnType<typeof setTimeout> | undefined
	private stops: (() => void)[] = []

	public get hookKey(): string {
		return `quest.${this.kind}.hook`
	}

	public get number(): string {
		return questNumber(this.kind)
	}

	public get inks(): QuestInks {
		return questInks(this.kind)
	}

	public attached(): void {
		this.detached = false
		this.observer = new IntersectionObserver(
			(entries) => {
				this.seen = entries.some((e) => e.intersectionRatio >= SEEN)
				this.schedule()
			},
			{ root: this.host.closest('.concert-scroll'), threshold: SEEN },
		)
		this.observer.observe(this.host)
		// What covers the Timetable says when it opens or closes.
		const retry = (): void => this.schedule()
		this.stops = [this.sheets.onChange(retry), this.prompts.onChange(retry)]
		document.addEventListener('close', retry, true)
		this.stops.push(() => document.removeEventListener('close', retry, true))
		void this.prepare()
	}

	public detaching(): void {
		this.detached = true
		this.observer?.disconnect()
		this.observer = null
		for (const stop of this.stops) stop()
		this.stops = []
		clearTimeout(this.timer)
		clearTimeout(this.soundTimer)
		this.timer = undefined
	}

	public press(from: HTMLElement): void {
		// A press is also where the browser lets sound start.
		this.audio.unlock()
		this.state = 'rest'
		this.host.dispatchEvent(
			new CustomEvent<QuestPress>('quest-press', {
				bubbles: true,
				detail: { kind: this.kind, from },
			}),
		)
	}

	private async prepare(): Promise<void> {
		const hook = this.host.querySelector('.s-hook')?.textContent ?? ''
		const [{ questArt }] = await Promise.all([
			import('./quest-art'),
			questFonts(hook),
		])
		this.art = questArt(this.kind, this.year)
		this.fontsReady = true
		this.schedule()
	}

	private get isCovered(): boolean {
		return (
			this.sheets.openCount > 0 ||
			this.prompts.isHomeAreaPromptOpen ||
			this.prompts.isCelebrationOpen ||
			document.querySelector('dialog[open]') !== null
		)
	}

	private schedule(): void {
		if (this.detached || this.state !== 'wait' || this.timer !== undefined)
			return
		if (!this.fontsReady || !this.seen || this.isCovered) return
		this.timer = setTimeout(
			() => {
				this.timer = undefined
				// Something may have covered the screen in the meantime.
				if (this.isCovered || !this.seen) return
				this.enter()
			},
			this.arrival === 'next' ? NEXT_MS : ENTER_MS,
		)
	}

	private enter(): void {
		this.host.dispatchEvent(
			new CustomEvent<QuestKind>('quest-shown', {
				bubbles: true,
				detail: this.kind,
			}),
		)
		const still = !this.animation.enabled || this.animation.reducedMotion
		if (this.arrival === 'next') {
			this.soundTimer = setTimeout(
				() => this.audio.playPaper('slide'),
				still ? 0 : NEXT_SOUND_MS,
			)
		}
		if (still) {
			this.state = 'rest'
			return
		}
		this.state = 'fly'
		this.timer = setTimeout(() => {
			this.timer = undefined
			this.state = 'rest'
		}, FLIGHT_MS)
	}
}

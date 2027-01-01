import { bindable, BindingMode, ILogger, INode, resolve, watch } from 'aurelia'

import { IAnimationPreference } from '../../services/animation-preference'
import { IAudioEngine } from '../../services/audio-engine'
import {
	FILM_AFTER_TAP,
	type OpeningFilm,
	waitsForTap,
} from './opening/opening-film'
import type { OpeningPlaces } from './opening/opening-places'
import type { OpeningPlayback } from './opening/opening-player'
import { IOpeningPlayerLoader } from './opening/opening-player-loader'
import { OpeningSound } from './opening/opening-sound'
import { IOpeningSoundLoader } from './opening/opening-sound-loader'

/**
 * What the opening does: it waits for the visitor's tap, plays its film, or
 * shows the complete name, as the film's picture or, for a film that cannot be
 * drawn, as text.
 */
export type OpeningState = 'waiting' | 'playing' | 'complete' | 'standing-in'

/** How the opening gives way to Screen 1 (welcome-change.css). */
export type OpeningChange = 'letters' | 'record' | 'line' | 'fade'

/** How long the waiting picture stands before the words say what a tap does. */
const WORDS_AFTER_MS = 4000
/** How long the film waits for a sound that is not ready. */
const SOUND_WAIT_MS = 1000

const after = (ms: number): Promise<void> =>
	new Promise((resolve) => setTimeout(resolve, ms))

/**
 * Welcome's opening: the service name on a screen of its own, played as an
 * opening film. Beam and Signal first show a picture that waits for the
 * visitor's tap, which starts the film with its sound; the others play by
 * themselves. Once the name is complete, a control leads on to Screen 1.
 *
 * It tells, once each, that the opening's first picture was drawn (`film-seen`,
 * not for a still picture) and that the film played with its sound
 * (`film-heard`), and the way on with `see-hero`; the caller scrolls, and holds
 * the page while `holdsPage` is set.
 */
export class WelcomeOpening {
	private readonly host = resolve(INode) as HTMLElement
	private readonly logger = resolve(ILogger).scopeTo('WelcomeOpening')
	private readonly animation = resolve(IAnimationPreference)
	private readonly loader = resolve(IOpeningPlayerLoader)

	/** The film to play, which stays the same while the opening is shown. */
	@bindable public film!: OpeningFilm

	/** Whether any of the opening can be seen; out of sight its picture rests. */
	@bindable public inView = true

	/** The film the visitor started plays, so the page must not scroll. */
	@bindable({ mode: BindingMode.fromView }) public holdsPage = false

	public state: OpeningState = 'playing'
	/** A picture is on the screen, and the text steps back. */
	public drawn = false
	/** The words say what a tap does. */
	public worded = false
	public places: OpeningPlaces | null = null

	/** Set by `ref` in the template. */
	public canvas!: HTMLCanvasElement

	private readonly sound = new OpeningSound(
		resolve(IAudioEngine),
		resolve(IOpeningSoundLoader),
		{
			heard: () => this.tellHeard(),
			failed: (cause) =>
				this.logger.warn('The opening film has no sound', { error: cause }),
		},
	)
	private player: OpeningPlayback | null = null
	private wordsTimer: ReturnType<typeof setTimeout> | undefined
	/** Counts the starts of the opening, so a late step of an old one is stale. */
	private round = 0
	private seen = false
	private heard = false
	private attachedNow = false

	/** The waiting picture is there and takes the visitor's tap. */
	public get takesTap(): boolean {
		return this.drawn && this.state === 'waiting'
	}

	/** The way on is shown with the words, and once the name is complete. */
	public get leadsOn(): boolean {
		return (
			(this.takesTap && this.worded) ||
			this.state === 'complete' ||
			this.state === 'standing-in'
		)
	}

	public get change(): OpeningChange {
		if (!this.drawn || this.animation.reducedMotion) return 'fade'
		if (this.film === 'signal') return 'line'
		if (this.film !== 'beam') return 'fade'
		return this.state === 'waiting' ? 'record' : 'letters'
	}

	public attached(): void {
		this.attachedNow = true
		void this.start()
	}

	public detaching(): void {
		this.attachedNow = false
		this.release()
	}

	/**
	 * The tap on the waiting picture: the film starts with its sound, or without
	 * it when the sound takes too long.
	 */
	public async play(event: MouseEvent): Promise<void> {
		const { film, player } = this
		if (!player || !this.takesTap || !waitsForTap(film)) return
		const round = ++this.round
		this.state = 'playing'
		this.holdsPage = true
		this.stopWords()
		this.sound.start()
		// A key has no place on the picture; its tap comes from the middle.
		const { width, height } = this.canvas.getBoundingClientRect()
		const [x, y] =
			event.detail === 0 ? [width / 2, height / 2] : this.placeOf(event)
		player.giveWay(x, y)
		// The button goes with its tap; from here the next Tab reaches the way on.
		this.host.focus({ preventScroll: true })
		await Promise.all([
			after(FILM_AFTER_TAP[film] * 1000),
			Promise.race([this.sound.settled(), after(SOUND_WAIT_MS)]),
		])
		if (round === this.round) player.play(film, false)
	}

	public seeHero(): void {
		this.host.dispatchEvent(new CustomEvent('see-hero', { bubbles: true }))
	}

	/** A tap that no control took lands on the film's picture. */
	public tapPicture(event: MouseEvent): void {
		if (event.target === this.host) this.player?.tap(...this.placeOf(event))
	}

	public pointAt(event: PointerEvent): void {
		this.player?.point(...this.placeOf(event))
	}

	public press(event: PointerEvent): void {
		this.pointAt(event)
		this.player?.press(true)
	}

	public letGo(event: PointerEvent): void {
		this.player?.press(false)
		// A finger is gone with its tap; a mouse stays over the picture.
		if (event.pointerType !== 'mouse') this.player?.unpoint()
	}

	public unpoint(): void {
		this.player?.unpoint()
	}

	protected inViewChanged(): void {
		this.player?.setInView(this.inView)
	}

	@watch((vm: WelcomeOpening) => vm.animation.reducedMotion)
	protected reducedMotionChanged(): void {
		if (this.player) this.begin()
	}

	private async start(): Promise<void> {
		try {
			const player = await this.loader.start(this.canvas, {
				drawn: () => this.onDrawn(),
				laidOut: (places) => {
					this.places = places
				},
				complete: () => {
					this.state = 'complete'
					this.holdsPage = false
				},
				lost: () => {
					this.drawn = false
					this.holdsPage = false
				},
				failed: (cause) => this.fail(cause),
				runs: (from) => this.sound.runs(from),
				stands: () => this.sound.stands(),
				burst: (at) => this.sound.burst(at),
			})
			if (!this.attachedNow) {
				player.dispose()
				return
			}
			this.player = player
		} catch (cause) {
			this.fail(cause)
			return
		}
		this.player.setInView(this.inView)
		this.begin()
	}

	/** Waits for the tap, or plays a film that does not. */
	private begin(): void {
		const { film, player } = this
		if (!player) return
		this.round++
		this.stopWords()
		this.sound.end()
		this.holdsPage = false
		const still = this.animation.reducedMotion
		if (!still && waitsForTap(film)) {
			this.state = 'waiting'
			player.wait(film)
		} else {
			this.state = 'playing'
			player.play(film, still)
		}
	}

	private onDrawn(): void {
		this.drawn = true
		this.tellSeen()
		if (this.state !== 'waiting') return
		this.sound.make(this.film)
		this.wordsTimer ??= setTimeout(() => {
			this.worded = true
		}, WORDS_AFTER_MS)
	}

	private stopWords(): void {
		clearTimeout(this.wordsTimer)
		this.wordsTimer = undefined
		this.worded = false
	}

	/** Where on the picture the pointer is, in CSS pixels. */
	private placeOf(event: MouseEvent): [x: number, y: number] {
		const box = this.canvas.getBoundingClientRect()
		return [event.clientX - box.left, event.clientY - box.top]
	}

	private tellSeen(): void {
		if (this.seen || this.animation.reducedMotion) return
		this.seen = true
		this.host.dispatchEvent(new CustomEvent('film-seen', { bubbles: true }))
	}

	private tellHeard(): void {
		if (this.heard) return
		this.heard = true
		this.host.dispatchEvent(new CustomEvent('film-heard', { bubbles: true }))
	}

	private fail(cause: unknown): void {
		if (!this.attachedNow) return
		this.logger.warn('The opening film cannot be drawn; the name stays text', {
			error: cause,
		})
		this.release()
		this.drawn = false
		this.state = 'standing-in'
	}

	private release(): void {
		this.round++
		this.stopWords()
		this.sound.end()
		this.player?.dispose()
		this.player = null
		this.holdsPage = false
	}
}

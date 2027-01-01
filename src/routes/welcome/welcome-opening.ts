import { bindable, ILogger, INode, resolve, watch } from 'aurelia'

import { IAnimationPreference } from '../../services/animation-preference'
import { IAudioEngine } from '../../services/audio-engine'
import type { OpeningFilm } from './opening/opening-film'
import { clamp01 } from './opening/opening-motion'
import type { OpeningPlayback } from './opening/opening-player'
import { IOpeningPlayerLoader } from './opening/opening-player-loader'
import { OpeningSound } from './opening/opening-sound'
import { IOpeningSoundLoader } from './opening/opening-sound-loader'

/** The share of the opening from which it is on the screen, less than a pixel. */
const IN_VIEW = 0.001

/**
 * Welcome's opening: the service name on a screen of its own, played as an
 * opening film, with a sound control, a pause control and a control that leads
 * on to Screen 1. The name is text until the film's first picture is drawn, and
 * stays text where the film cannot be drawn.
 *
 * It tells, once each, that the film's first picture was drawn (`film-seen`,
 * not for a still picture) and that the film played with its sound
 * (`film-heard`), and the way on with `see-hero`; the caller scrolls.
 */
export class WelcomeOpening {
	private readonly host = resolve(INode) as HTMLElement
	private readonly logger = resolve(ILogger).scopeTo('WelcomeOpening')
	private readonly animation = resolve(IAnimationPreference)
	private readonly loader = resolve(IOpeningPlayerLoader)
	private readonly audio = resolve(IAudioEngine)
	private readonly soundLoader = resolve(IOpeningSoundLoader)

	/** The film to play, which stays the same while the opening is shown. */
	@bindable public film!: OpeningFilm

	/** Off on every visit: a browser starts no sound before a tap. */
	public readonly sound = new OpeningSound(this.audio, this.soundLoader)

	/** The film's picture is on the screen, and the text steps back. */
	public drawn = false
	/** The film cannot be drawn; the text stands in for it. */
	public failed = false
	/** LIVERTY MUSIC stands complete. */
	public complete = false
	public paused = false

	/** Set by `ref` in the template. */
	public canvas!: HTMLCanvasElement

	private player: OpeningPlayback | null = null
	private soundLoading = false
	private seen = false
	private heard = false
	private attachedNow = false
	private viewObserver: IntersectionObserver | null = null
	private scroller: HTMLElement | null = null

	/** A film plays or is paused, so there is something to pause. */
	public get pausable(): boolean {
		return this.drawn && !this.failed && !this.animation.reducedMotion
	}

	/** The film plays and has a sound that Sound Effects allows. */
	public get hearable(): boolean {
		return this.pausable && this.soundLoader.has(this.film) && !this.audio.muted
	}

	/** The way on is shown once the name is complete, as a film or as text. */
	public get leadsOn(): boolean {
		return this.complete || this.failed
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
	 * Turns the sound off, or on: then the film plays from its start with it, as
	 * soon as it is loaded. Until then the film goes on in silence.
	 */
	public async toggleSound(): Promise<void> {
		if (this.sound.on) {
			this.sound.turnOff()
			return
		}
		if (this.soundLoading) return
		this.soundLoading = true
		try {
			await this.sound.turnOn(this.film)
		} catch (cause) {
			this.logger.warn('The sound of the opening film cannot be loaded', {
				error: cause,
			})
			return
		} finally {
			this.soundLoading = false
		}
		if (this.player) this.playFromStart()
		else this.sound.turnOff()
	}

	public togglePause(): void {
		this.paused = !this.paused
		if (this.paused) this.player?.pause()
		else this.player?.resume()
	}

	public seeHero(): void {
		this.host.dispatchEvent(new CustomEvent('see-hero', { bubbles: true }))
	}

	/** A tap that no control took lands on the picture. */
	public tapPicture(event: MouseEvent): void {
		if (event.target !== this.host) return
		const box = this.canvas.getBoundingClientRect()
		this.player?.tap(event.clientX - box.left, event.clientY - box.top)
	}

	public pointAt(event: PointerEvent): void {
		const box = this.canvas.getBoundingClientRect()
		this.player?.point(
			((event.clientX - box.left) / box.width) * 2 - 1,
			((event.clientY - box.top) / box.height) * 2 - 1,
		)
	}

	@watch((vm: WelcomeOpening) => vm.animation.reducedMotion)
	protected reducedMotionChanged(): void {
		if (this.player) this.playFromStart()
	}

	private async start(): Promise<void> {
		try {
			const player = await this.loader.start(this.canvas, {
				drawn: () => {
					this.drawn = true
					this.tellSeen()
				},
				complete: () => {
					this.complete = true
				},
				lost: () => {
					this.drawn = false
				},
				failed: (cause) => this.fail(cause),
				runs: (from) => {
					this.sound.runs(from)
					if (this.sound.on) this.tellHeard()
				},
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
		this.followScroll()
		this.playFromStart()
	}

	private playFromStart(): void {
		this.paused = false
		if (!this.player) return
		this.complete = false
		this.player.play(this.film, this.animation.reducedMotion)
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

	/** Tells the film whether it is on the screen and how far it is scrolled away. */
	private followScroll(): void {
		// By the share in view: with Screen 1 in its place the opening still touches
		// the edge of the viewport, which counts as intersecting.
		this.viewObserver = new IntersectionObserver(
			(entries) => {
				for (const entry of entries) {
					this.player?.setInView(entry.intersectionRatio >= IN_VIEW)
				}
			},
			{ threshold: IN_VIEW },
		)
		this.viewObserver.observe(this.host)
		this.scroller = this.host.parentElement
		this.scroller?.addEventListener('scroll', this.onScroll, { passive: true })
	}

	private readonly onScroll = (): void => {
		if (!this.scroller) return
		const box = this.host.getBoundingClientRect()
		const top = this.scroller.getBoundingClientRect().top
		if (box.height > 0) {
			this.player?.setScrolled(clamp01((top - box.top) / box.height))
		}
	}

	private fail(cause: unknown): void {
		if (!this.attachedNow) return
		this.logger.warn('The opening film cannot be drawn; the name stays text', {
			error: cause,
		})
		this.release()
		this.drawn = false
		this.paused = false
		this.failed = true
	}

	private release(): void {
		this.player?.dispose()
		this.player = null
		this.sound.turnOff()
		this.viewObserver?.disconnect()
		this.viewObserver = null
		this.scroller?.removeEventListener('scroll', this.onScroll)
		this.scroller = null
	}
}

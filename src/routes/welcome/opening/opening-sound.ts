import type { IAudioEngine } from '../../../services/audio-engine'
import type { OpeningFilm } from './opening-film'
import type { IOpeningSoundLoader } from './opening-sound-loader'
import type { OpeningClips } from './sounds/studio'

/** What the screen around the film hears from its sound. */
export interface OpeningSoundEvents {
	/** The film is heard, from its start or from where it is. */
	heard(): void
	/** The sound cannot be loaded or made; the film stays silent. */
	failed(cause: unknown): void
}

/**
 * The sound of an opening film. It keeps no time of its own: the film tells it
 * when its clock runs, from which moment, and when it stands
 * (`OpeningEvents`), so everything that stops the picture stops the sound.
 */
export class OpeningSound {
	private clips: OpeningClips | null = null
	private making: Promise<void> | null = null
	/** The visitor started the film, which allows its sound. */
	private started = false
	/** The film's clock runs: from which moment, and since when. */
	private running: { readonly from: number; readonly at: number } | null = null
	/** The moment of the film of the last tap that counted, in seconds. */
	private tappedAt: number | null = null
	private playing: (() => void)[] = []

	constructor(
		private readonly audio: IAudioEngine,
		private readonly loader: IOpeningSoundLoader,
		private readonly events: OpeningSoundEvents,
	) {}

	/**
	 * Makes the sound of the film, which needs no tap. With Sound Effects off, or
	 * for a film without a sound, there is none to make.
	 */
	public make(film: OpeningFilm): void {
		if (this.making || this.audio.muted || !this.loader.has(film)) return
		this.making = this.loader.load(film).then(
			(clips) => {
				this.clips = clips
				if (this.running) this.join(this.running)
			},
			(cause: unknown) => this.events.failed(cause),
		)
	}

	/** Resolves once the sound is ready, or known not to come. */
	public async settled(): Promise<void> {
		await this.making
	}

	/**
	 * Allows the sound. Call it in the visitor's tap, outside which a browser
	 * starts none.
	 */
	public start(): void {
		if (!this.making) return
		this.audio.unlock()
		this.started = true
	}

	/** Stops the sound until the visitor starts the film again. */
	public end(): void {
		this.started = false
		this.stands()
	}

	/** The film goes on from this moment, or starts at 0. */
	public runs(from: number): void {
		this.stop()
		if (this.tappedAt !== null && from < this.tappedAt) this.tappedAt = null
		this.running = { from, at: performance.now() }
		this.join(this.running)
	}

	/** The film's clock stands still. */
	public stands(): void {
		this.running = null
		this.stop()
	}

	/** A tap made the bleed burst at this moment of the film. */
	public burst(at: number): void {
		this.tappedAt = at
		if (this.started && this.clips) this.play(this.clips.tap, 0)
	}

	/** Plays what belongs to the moment the film has reached. */
	private join({ from, at }: { from: number; at: number }): void {
		const { clips } = this
		if (!this.started || !clips) return
		const now = from + (performance.now() - at) / 1000
		if (now < clips.film.duration) {
			this.play(clips.film, now)
			this.events.heard()
		}
		if (this.tappedAt !== null) this.play(clips.tap, now - this.tappedAt)
	}

	private play(clip: AudioBuffer, from: number): void {
		this.playing.push(this.audio.playClip(clip, from))
	}

	private stop(): void {
		for (const stop of this.playing) stop()
		this.playing = []
	}
}

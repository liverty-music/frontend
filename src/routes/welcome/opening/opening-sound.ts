import type { IAudioEngine } from '../../../services/audio-engine'
import type { OpeningFilm } from './opening-film'
import type { IOpeningSoundLoader } from './opening-sound-loader'
import type { OpeningClips } from './sounds/studio'

/**
 * The sound of an opening film. It keeps no time of its own: the film tells it
 * when its clock runs, from which moment, and when it stands
 * (`OpeningEvents`), so everything that stops the picture stops the sound.
 */
export class OpeningSound {
	/** The visitor turned the sound on, and it is ready to play. */
	public on = false

	private clips: OpeningClips | null = null
	/** The moment of the film of the last tap that counted, in seconds. */
	private tappedAt: number | null = null
	private playing: (() => void)[] = []

	constructor(
		private readonly audio: IAudioEngine,
		private readonly loader: IOpeningSoundLoader,
	) {}

	/**
	 * Loads the sound of the film and turns it on. Call it in the visitor's tap,
	 * outside which a browser starts no sound. Rejects when it cannot be loaded.
	 */
	public async turnOn(film: OpeningFilm): Promise<void> {
		this.audio.unlock()
		this.clips ??= await this.loader.load(film)
		this.on = true
	}

	public turnOff(): void {
		this.on = false
		this.stop()
	}

	/** The film goes on from this moment, or starts at 0. */
	public runs(from: number): void {
		this.stop()
		if (this.tappedAt !== null && from < this.tappedAt) this.tappedAt = null
		if (!this.on || !this.clips) return
		this.play(this.clips.film, from)
		if (this.tappedAt !== null) {
			this.play(this.clips.tap, from - this.tappedAt)
		}
	}

	public stands(): void {
		this.stop()
	}

	/** A tap made the bleed burst at this moment of the film. */
	public burst(at: number): void {
		this.tappedAt = at
		if (this.on && this.clips) this.play(this.clips.tap, 0)
	}

	private play(clip: AudioBuffer, from: number): void {
		this.playing.push(this.audio.playClip(clip, from))
	}

	private stop(): void {
		for (const stop of this.playing) stop()
		this.playing = []
	}
}

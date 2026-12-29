import { bindable, INode, resolve } from 'aurelia'

import { type LyricLine, toLyrics, toSpoken } from '../../lib/tutorial/lyrics'
import { IAnimationPreference } from '../../services/animation-preference'
import { IAudioEngine } from '../../services/audio-engine'

/** The wall lights up before the first character (ms). */
const LEAD_MS = 430
/** Between two characters, and between two lines (ms). */
const CHAR_MS = 68
const LINE_MS = 320
/** After the last character, before the closing phrase (ms). */
const END_MS = 260

/**
 * A tutorial's words on a venue LED wall, flown from a truss between two line
 * arrays. The words appear one character at a time like lyrics, each with a
 * soft note, over an equalizer that keeps moving. A tap shows them all. A
 * screen reader gets the whole line from the start; with reduced motion there
 * is no animation and no sound. It says `tutorial-shown` once the whole line is
 * on the wall.
 */
export class TutorialRig {
	/** The translated words; a newline starts a new line of the wall. */
	@bindable public text = ''
	/** The id of the spoken text, for a target that names it as its description. */
	@bindable public textId = ''

	public lines: LyricLine[] = []
	public spoken = ''
	/** How many characters are lit. */
	public count = 0
	public isStill = false

	private readonly element = resolve(INode) as HTMLElement
	private readonly motion = resolve(IAnimationPreference)
	private readonly audio = resolve(IAudioEngine)
	private timer: ReturnType<typeof setTimeout> | null = null
	private total = 0
	private notes = 0
	private isAttached = false
	// Releases the hold on creating the audio context; null when no line is
	// being written.
	private releaseAudioHold: (() => void) | null = null

	public attached(): void {
		this.isAttached = true
		this.restart()
	}

	public textChanged(): void {
		if (this.isAttached) this.restart()
	}

	public detaching(): void {
		this.isAttached = false
		this.stop()
	}

	/** A tap: the whole line at once, with the closing phrase. */
	public complete(): void {
		this.audio.unlock()
		if (this.count >= this.total) return
		this.finish()
	}

	private restart(): void {
		this.stop()
		this.lines = toLyrics(this.text)
		this.spoken = toSpoken(this.text)
		this.total = this.lines.reduce(
			(sum, l) => sum + l.words.reduce((n, word) => n + word.length, 0),
			0,
		)
		this.notes = 0
		this.isStill = this.motion.reducedMotion
		if (this.isStill) {
			this.count = this.total
			this.say()
			return
		}
		this.count = 0
		// Creating the audio context stops the page: not while a line is written.
		this.releaseAudioHold = this.audio.holdCreation()
		this.timer = setTimeout(() => this.step(), LEAD_MS)
	}

	private step(): void {
		const chars = this.lines.map((l) => l.words.flat())
		const line = chars.find((c) => c.some((x) => x.index === this.count))
		const char = line?.find((x) => x.index === this.count)
		if (!line || !char) {
			this.finish()
			return
		}
		this.count++
		if (!char.silent) this.audio.playTutorialNote(this.notes++)
		if (this.count >= this.total) {
			this.timer = setTimeout(() => this.finish(), END_MS)
			return
		}
		const isLineEnd = char === line[line.length - 1]
		this.timer = setTimeout(() => this.step(), isLineEnd ? LINE_MS : CHAR_MS)
	}

	private finish(): void {
		this.stop()
		this.count = this.total
		this.audio.playTutorialFlourish()
		this.say()
	}

	private say(): void {
		this.element.dispatchEvent(
			new CustomEvent('tutorial-shown', { bubbles: true }),
		)
	}

	private stop(): void {
		if (this.timer !== null) clearTimeout(this.timer)
		this.timer = null
		this.releaseAudioHold?.()
		this.releaseAudioHold = null
	}
}

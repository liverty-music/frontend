/**
 * How sharp the opening's picture is. A device that draws late lowers the
 * resolution instead of slowing the film down; a display that refreshes slowly
 * by itself gets the full resolution back, because a softer picture gains it
 * nothing (a laptop on battery ran at 41 Hz on 2026-12-23).
 */

/**
 * What the rule looks at before it decides: 24 pictures, or fewer when they
 * take longer than 0.6 s, so that a very slow device does not wait for seconds.
 */
const WINDOW = 24
const WINDOW_MS = 600
const FEWEST = 4
/** The mean interval, in milliseconds, above which pictures come late (48 Hz). */
const LATE = 21
/** What one step leaves of the resolution, and where the steps end. */
const STEP = 0.82
const LOWEST = 0.45
/** After this many steps without the gain below, the display is the slow part. */
const TRIES = 3
const NO_GAIN = 0.85
/** How far above its own pace a slow display may be before it counts as late. */
const PACE_MARGIN = 1.25
/** A single gap this long is a hiccup of the page, not the pace of the device. */
const HICCUP = 200

/** Pixels of the picture at most, and device pixels per CSS pixel at most. */
const MOST_PIXELS = 2.1e6
const MOST_RATIO = 1.75

/** Device pixels per CSS pixel of the picture, at `scale` of the resolution. */
export function pictureRatio(
	width: number,
	height: number,
	devicePixelRatio: number,
	scale: number,
): number {
	return (
		Math.min(
			devicePixelRatio || 1,
			MOST_RATIO,
			Math.sqrt(MOST_PIXELS / (width * height)),
		) * scale
	)
}

export class OpeningResolution {
	/** The share of the full resolution to draw at. */
	public scale = 1

	private late = LATE
	private sum = 0
	private count = 0
	private lastWasLong = false
	/** Where the steps began: the scale and the interval then, and the steps since. */
	private trial: { scale: number; interval: number; steps: number } | null =
		null

	/** Forget the pictures seen so far, when the film starts over or goes on. */
	public restart(): void {
		this.sum = 0
		this.count = 0
		this.lastWasLong = false
	}

	/**
	 * Tell the interval since the picture before, in milliseconds. Returns
	 * whether `scale` changed.
	 */
	public drew(interval: number): boolean {
		const long = interval >= HICCUP
		const hiccup = long && !this.lastWasLong
		this.lastWasLong = long
		if (hiccup) return false
		this.sum += interval
		this.count++
		const enough =
			this.count >= WINDOW || (this.count >= FEWEST && this.sum >= WINDOW_MS)
		if (!enough) return false
		const mean = this.sum / this.count
		this.sum = 0
		this.count = 0
		return this.decide(mean)
	}

	private decide(interval: number): boolean {
		if (interval <= this.late) {
			// The steps so far were enough; a later slowdown is judged on its own.
			this.trial = null
			return false
		}
		if (this.trial?.steps === TRIES) {
			const { scale, interval: before } = this.trial
			this.trial = null
			if (interval > before * NO_GAIN) {
				this.scale = scale
				this.late = interval * PACE_MARGIN
				return true
			}
		}
		if (this.scale <= LOWEST) return false
		this.trial ??= { scale: this.scale, interval, steps: 0 }
		this.trial.steps++
		this.scale *= STEP
		return true
	}
}

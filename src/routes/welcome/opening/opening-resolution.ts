/**
 * How sharp the opening's picture is. A device that draws late lowers the
 * resolution instead of slowing the film down; a display that refreshes slowly
 * by itself gets the full resolution back, because a softer picture gains it
 * nothing (a laptop on battery ran at 41 Hz on 2026-12-23). A device that was
 * only busy, as while the app starts, gets it back too.
 */

/**
 * What the rule looks at before it decides: 24 pictures, or fewer when they
 * take longer than 0.6 s, so that a very slow device does not wait for seconds.
 */
const WINDOW = 24
const WINDOW_MS = 600
const FEWEST = 4
/** The median interval, in milliseconds, above which pictures come late (48 Hz). */
const LATE = 21
/** What one step leaves of the resolution, and where the steps end. */
const STEP = 0.82
const LOWEST = 0.45
/** After this many steps without the gain below, the display is the slow part. */
const TRIES = 3
const NO_GAIN = 0.85
/** How far above its own pace a slow display may be before it counts as late. */
const PACE_MARGIN = 1.25
/**
 * After this many windows in time the picture gets a step of its resolution
 * back, and how many times longer it waits after a step that did not last. The
 * first wait lets a starting app catch up; the growing one keeps a device at its
 * limit from going up and down all the time.
 */
const PATIENCE = 2
const PATIENCE_GROWS = 4
/** A step up has lasted after this many windows in time (6 s at 60 Hz). */
const LASTED = 16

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
	private intervals: number[] = []
	private total = 0
	/** Where the steps began: the scale and the interval then, and the steps since. */
	private trial: { scale: number; interval: number; steps: number } | null =
		null
	private patience = PATIENCE
	private inTime = 0
	/** The last step was one up, and has yet to last. */
	private climbed = false

	/** Forget the pictures seen so far, when the film starts over or goes on. */
	public restart(): void {
		this.intervals = []
		this.total = 0
	}

	/**
	 * Tell the interval since the picture before, in milliseconds. Returns
	 * whether `scale` changed.
	 */
	public drew(interval: number): boolean {
		this.intervals.push(interval)
		this.total += interval
		const { length } = this.intervals
		const enough =
			length >= WINDOW || (length >= FEWEST && this.total >= WINDOW_MS)
		if (!enough) return false
		// The median, not the mean: the page's own work holds up single pictures
		// for a tenth of a second and more, which a softer picture does not cure.
		const median = this.intervals.sort((a, b) => a - b)[length >> 1]
		this.restart()
		return this.decide(median)
	}

	private decide(interval: number): boolean {
		return interval > this.late ? this.stepDown(interval) : this.stepUp()
	}

	private stepDown(interval: number): boolean {
		this.inTime = 0
		if (this.climbed) {
			this.climbed = false
			this.patience *= PATIENCE_GROWS
			this.scale *= STEP
			return true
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

	/** Pictures in time earn the resolution back, step by step. */
	private stepUp(): boolean {
		// The steps down so far were enough; a later slowdown is judged on its own.
		this.trial = null
		this.inTime++
		if (this.climbed && this.inTime >= LASTED) {
			this.climbed = false
			this.patience = PATIENCE
		}
		if (this.scale >= 1 || this.inTime < this.patience) return false
		this.inTime = 0
		this.climbed = true
		this.scale = Math.min(1, this.scale / STEP)
		return true
	}
}

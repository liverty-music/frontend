import type { DiscoveryFramesProps } from '../../services/analytics-events'

/** A visit with fewer measured frames sends no frame-timing event. */
export const MIN_FRAME_SAMPLES = 30
/** Samples kept per visit: about one minute at 60 frames per second. */
export const MAX_FRAME_SAMPLES = 3600
/** The entrance is judged over this long after the first bubble is drawn. */
export const ENTRANCE_WINDOW_MS = 2200

/** The frame figures of one visit, before the canvas adds its own state. */
export type FrameSummary = Pick<
	DiscoveryFramesProps,
	| 'frames'
	| 'interval_p50_ms'
	| 'interval_p95_ms'
	| 'longest_ms'
	| 'over_50ms'
	| 'entrance_frames'
	| 'entrance_p95_ms'
	| 'entrance_longest_ms'
>

/** The frame intervals of the first field's entrance. */
interface EntranceWindow {
	readonly samples: number[]
	elapsedMs: number
}

/**
 * The frame intervals of one Discovery visit. The canvas records an interval
 * only for a frame of its running loop, so paused time (search mode, the All
 * Nearby view, a hidden page) is never recorded. When the first field bleeds
 * in, the intervals of its first `ENTRANCE_WINDOW_MS` are also kept apart.
 * `finish` ends the visit once.
 */
export class FrameTimings {
	private readonly samples: number[] = []
	private finished = false
	// Null until the first bubble of a field that bleeds in is drawn, and again
	// when the field is paused before the window is over.
	private entrance: EntranceWindow | null = null
	private entranceStarted = false

	/** Record one frame interval in ms; later samples past the cap are dropped. */
	public record(intervalMs: number): void {
		if (this.finished || intervalMs <= 0) return
		if (this.entrance && this.entrance.elapsedMs < ENTRANCE_WINDOW_MS) {
			this.entrance.samples.push(intervalMs)
			this.entrance.elapsedMs += intervalMs
		}
		if (this.samples.length >= MAX_FRAME_SAMPLES) return
		this.samples.push(intervalMs)
	}

	/**
	 * A bubble of a field that bleeds in is on screen: the entrance's window
	 * opens with the first one. Later calls change nothing.
	 */
	public startEntrance(): void {
		if (this.entranceStarted) return
		this.entranceStarted = true
		this.entrance = { samples: [], elapsedMs: 0 }
	}

	/** The field is paused: an entrance still under way is not reported. */
	public cutEntrance(): void {
		if (this.entrance && this.entrance.elapsedMs < ENTRANCE_WINDOW_MS) {
			this.entrance = null
		}
	}

	/**
	 * End the visit: the figures the first time it is called with enough
	 * samples, null otherwise and on every later call.
	 */
	public finish(): FrameSummary | null {
		if (this.finished) return null
		this.finished = true
		const n = this.samples.length
		if (n < MIN_FRAME_SAMPLES) return null
		const sorted = this.samples.toSorted((a, b) => a - b)
		return {
			frames: n,
			interval_p50_ms: round1(quantile(sorted, 0.5)),
			interval_p95_ms: round1(quantile(sorted, 0.95)),
			longest_ms: Math.round(sorted[n - 1]),
			over_50ms: this.samples.filter((s) => s > 50).length,
			...this.entranceSummary(),
		}
	}

	private entranceSummary(): Partial<FrameSummary> {
		if (!this.entrance || this.entrance.elapsedMs < ENTRANCE_WINDOW_MS) {
			return {}
		}
		const sorted = this.entrance.samples.toSorted((a, b) => a - b)
		return {
			entrance_frames: sorted.length,
			entrance_p95_ms: round1(quantile(sorted, 0.95)),
			entrance_longest_ms: Math.round(sorted[sorted.length - 1]),
		}
	}
}

/** The value at share `p` of `sorted`, which is ascending and not empty. */
function quantile(sorted: readonly number[], p: number): number {
	return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))]
}

function round1(ms: number): number {
	return Math.round(ms * 10) / 10
}

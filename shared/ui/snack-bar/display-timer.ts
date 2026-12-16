/** Why a snack's display time is not running. */
export type PauseReason = 'held' | 'hovered' | 'focused' | 'scrolling'

/** The clock and timer functions a `DisplayTimer` runs on. */
export interface TimerClock {
	now(): number
	setTimeout(callback: () => void, ms: number): ReturnType<typeof setTimeout>
	clearTimeout(handle: ReturnType<typeof setTimeout>): void
}

/**
 * The page's clock, read at each call, so a unit spec's fake timers drive it.
 */
export const pageClock: TimerClock = {
	now: () => Date.now(),
	setTimeout: (callback, ms) => setTimeout(callback, ms),
	clearTimeout: (handle) => clearTimeout(handle),
}

/**
 * How long a shown snack has left. The time runs only while nothing pauses it:
 * a finger or pointer holding the snack, a pointer over it, keyboard focus
 * inside it, or a swipe still moving it. When the last reason goes, the time
 * that was left runs on; when it runs out, `onExpire` is called once.
 *
 * It knows nothing of the DOM: `SnackItem` maps its events to `pause` and
 * `resume`, so the rules are unit-tested here on their own.
 */
export class DisplayTimer {
	private readonly reasons = new Set<PauseReason>()
	private handle: ReturnType<typeof setTimeout> | null = null
	private deadline = 0
	private remaining = 0
	private stopped = true

	constructor(
		private readonly onExpire: () => void,
		private readonly clock: TimerClock = pageClock,
	) {}

	/** Starts `ms` of display time, which runs unless something pauses it. */
	public start(ms: number): void {
		this.halt()
		this.remaining = ms
		this.stopped = false
		this.run()
	}

	/** Holds the time left until `reason` is resumed. */
	public pause(reason: PauseReason): void {
		this.reasons.add(reason)
		this.halt()
	}

	/** Lets the time run on once no other reason holds it. */
	public resume(reason: PauseReason): void {
		this.reasons.delete(reason)
		this.run()
	}

	/** Ends the display time for good: `onExpire` is not called. */
	public stop(): void {
		this.halt()
		this.stopped = true
	}

	private run(): void {
		if (this.stopped || this.reasons.size > 0 || this.handle !== null) return
		// setTimeout(fn, Infinity) would fire at once (ToInt32 overflow); a
		// snack that stays until the person acts never runs out.
		if (!Number.isFinite(this.remaining)) return
		this.deadline = this.clock.now() + this.remaining
		this.handle = this.clock.setTimeout(() => {
			this.handle = null
			this.stopped = true
			this.onExpire()
		}, this.remaining)
	}

	private halt(): void {
		if (this.handle === null) return
		this.clock.clearTimeout(this.handle)
		this.handle = null
		this.remaining = Math.max(0, this.deadline - this.clock.now())
	}
}

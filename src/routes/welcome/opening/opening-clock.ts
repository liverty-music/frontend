/**
 * The time of an opening film: wall time, minus the time the film was held
 * (paused, in the background or out of view). Every device therefore takes the
 * same time for a film, however few pictures it draws. Times go in as
 * milliseconds of one clock (`performance.now()`) and come out as seconds.
 */
export class OpeningClock {
	/** The wall time the film would have started at without any hold. */
	private startedAt: number | null = null
	private heldAt = 0

	/** The film starts over, running. */
	public restart(now: number): void {
		this.startedAt = now
		this.heldAt = 0
	}

	/** The film stands still. */
	public hold(now: number): void {
		this.heldAt = this.time(now)
		this.startedAt = null
	}

	/** The film goes on from where it stood. */
	public run(now: number): void {
		this.startedAt ??= now - this.heldAt * 1000
	}

	public time(now: number): number {
		return this.startedAt === null ? this.heldAt : (now - this.startedAt) / 1000
	}
}

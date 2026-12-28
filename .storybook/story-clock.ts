import type { TimerClock } from '../shared/ui/snack-bar/display-timer'

/**
 * A clock that moves only when the story advances it. A snack shown on it
 * keeps its time however slowly the runner paints, presses and asserts, so a
 * story checks the display time to the millisecond without waiting for it.
 * Register it as `ISnackClock`.
 */
export class StoryClock implements TimerClock {
	private time = 0
	private nextId = 1
	private readonly due = new Map<number, { at: number; run: () => void }>()

	public now(): number {
		return this.time
	}

	public setTimeout(
		callback: () => void,
		ms: number,
	): ReturnType<typeof setTimeout> {
		const id = this.nextId++
		this.due.set(id, { at: this.time + ms, run: callback })
		return id as unknown as ReturnType<typeof setTimeout>
	}

	public clearTimeout(handle: ReturnType<typeof setTimeout>): void {
		this.due.delete(handle as unknown as number)
	}

	/** Moves the time on by `ms`, running each callback that falls due. */
	public advance(ms: number): void {
		const end = this.time + ms
		for (;;) {
			let next: [number, { at: number; run: () => void }] | undefined
			for (const entry of this.due) {
				if (entry[1].at <= end && (!next || entry[1].at < next[1].at)) {
					next = entry
				}
			}
			if (!next) break
			this.due.delete(next[0])
			this.time = next[1].at
			next[1].run()
		}
		this.time = end
	}
}

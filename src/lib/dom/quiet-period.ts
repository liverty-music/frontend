/**
 * The most that one frame adds to the silence. A longer gap between two frames
 * means the page was stalled, not that nothing happened: the events of that
 * time have yet to be delivered.
 */
const LONGEST_FRAME_MS = 100

/**
 * Calls `done` once the page has rendered for `ms` with no `restart()`. It
 * stands in for a `scrollend` that never comes: each `scroll` event restarts it.
 *
 * The silence is counted in rendered frames, not by a timer, because a scroll
 * reports only while the page renders. A timer runs out during a stall of the
 * main thread, and the smooth scroll that waited behind the stall sends its
 * first `scroll` a varying number of frames later: a wait of two more frames
 * still ended before it on a busy machine. Frames keep coming whether or not
 * anything scrolls, so the wait always ends while the page is shown.
 */
export function quietPeriod(
	ms: number,
	done: () => void,
): { restart(): void; cancel(): void } {
	let frame = 0
	const cancel = (): void => cancelAnimationFrame(frame)
	return {
		restart(): void {
			cancel()
			let silent = 0
			let last: number | undefined
			const count = (now: number): void => {
				if (last !== undefined) silent += Math.min(now - last, LONGEST_FRAME_MS)
				last = now
				if (silent >= ms) done()
				else frame = requestAnimationFrame(count)
			}
			frame = requestAnimationFrame(count)
		},
		cancel,
	}
}

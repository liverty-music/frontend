/**
 * Calls `done` once `ms` pass with no `restart()` and two frames follow without
 * one either. It stands in for a `scrollend` that never comes: each `scroll`
 * event restarts it.
 *
 * The frames matter on a stalled page: the expired timer runs before the page
 * renders, so before the next `scroll` event of a scroll that is still on its
 * way. Without them the wait ended while the scroll had yet to report.
 */
export function quietPeriod(
	ms: number,
	done: () => void,
): { restart(): void; cancel(): void } {
	let timer: ReturnType<typeof setTimeout> | undefined
	let frame = 0
	const cancel = (): void => {
		clearTimeout(timer)
		cancelAnimationFrame(frame)
	}
	return {
		restart(): void {
			cancel()
			timer = setTimeout(() => {
				frame = requestAnimationFrame(() => {
					frame = requestAnimationFrame(done)
				})
			}, ms)
		},
		cancel,
	}
}

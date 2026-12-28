import { quietPeriod } from '../src/lib/dom/quiet-period'

/**
 * Runs `action` (a scroll) and resolves when the browser sends `scrollend` on
 * `scroll`, so a story reads the list at rest without counting frames. The
 * listener is registered before the action runs, so a scroll that ends at once
 * is not missed.
 *
 * `scrollend` is not sent for a scroll that moves nothing. Awaiting one would
 * hang until the test's own limit, so this rejects after `timeout` and says
 * what was awaited.
 */
export function scrollEnded(
	scroll: Element,
	action: () => void,
	timeout = 10_000,
): Promise<void> {
	return new Promise((resolve, reject) => {
		const timer = setTimeout(() => {
			scroll.removeEventListener('scrollend', onEnd)
			reject(
				new Error(
					`no scrollend within ${timeout} ms: a scroll that moves nothing was awaited (scrollend is not sent when the position does not change)`,
				),
			)
		}, timeout)
		const onEnd = () => {
			clearTimeout(timer)
			resolve()
		}
		scroll.addEventListener('scrollend', onEnd, { once: true })
		action()
	})
}

/** A silence this long after a `scroll` is rest, `scrollend` or not. */
const QUIET_MS = 1500

/**
 * Tracks whether `scroll` is at rest: `scroll` events have stopped and the
 * `scrollend` that follows them has arrived. Start it before the action that
 * scrolls (a smooth scroll sends no more than one `scrollend`, after the last
 * `scroll`), then `waitFor` it together with the place the scroll was meant to
 * reach. It reads "not at rest" only once a `scroll` event has been seen, so
 * pair it with a condition that is false until the scroll has begun.
 *
 * A `scrollend` does not always come (a snap on a sheet that has just opened
 * has gone without one on CI), so a long silence after the last `scroll` also
 * counts as rest, by the same `quietPeriod` as the bottom sheet's own dismiss:
 * a stall of the page is not silence.
 *
 * It listens on the window in the capture phase (these events do not bubble),
 * not on `scroll` itself, so a story that records the listeners a component
 * adds to its own element does not see this one.
 */
export function watchScrollRest(scroll: Element): {
	readonly atRest: boolean
	stop: () => void
} {
	const view = scroll.ownerDocument.defaultView as Window
	let atRest = true
	const wait = quietPeriod(QUIET_MS, () => {
		atRest = true
	})
	const onScroll = (e: Event) => {
		if (e.target !== scroll) return
		atRest = false
		wait.restart()
	}
	const onEnd = (e: Event) => {
		if (e.target !== scroll) return
		atRest = true
		wait.cancel()
	}
	view.addEventListener('scroll', onScroll, true)
	view.addEventListener('scrollend', onEnd, true)
	return {
		get atRest() {
			return atRest
		},
		stop() {
			wait.cancel()
			view.removeEventListener('scroll', onScroll, true)
			view.removeEventListener('scrollend', onEnd, true)
		},
	}
}

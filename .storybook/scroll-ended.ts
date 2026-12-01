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

/**
 * Tracks whether `scroll` is at rest: `scroll` events have stopped and the
 * `scrollend` that follows them has arrived. Start it before the action that
 * scrolls (a smooth scroll sends no more than one `scrollend`, after the last
 * `scroll`), then `waitFor` it together with the place the scroll was meant to
 * reach. It reads "not at rest" only once a `scroll` event has been seen, so
 * pair it with a condition that is false until the scroll has begun.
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
	const onScroll = (e: Event) => {
		if (e.target === scroll) atRest = false
	}
	const onEnd = (e: Event) => {
		if (e.target === scroll) atRest = true
	}
	view.addEventListener('scroll', onScroll, true)
	view.addEventListener('scrollend', onEnd, true)
	return {
		get atRest() {
			return atRest
		},
		stop() {
			view.removeEventListener('scroll', onScroll, true)
			view.removeEventListener('scrollend', onEnd, true)
		},
	}
}

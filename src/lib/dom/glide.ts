/** A scroll under way that the page moves by itself. */
export interface Glide {
	/** Ends it where it is; the page then snaps as after any scroll. */
	stop(): void
}

const easeInOut = (x: number): number =>
	x < 0.5 ? 4 * x ** 3 : 1 - (2 - 2 * x) ** 3 / 2

/**
 * Scrolls `scroller` until the top of `target` is at its top, within `duration`
 * milliseconds; 0 jumps. A finger, a wheel or a scrolling key takes over. For a change that
 * follows the scroll and would be over too soon in the browser's own smooth
 * scroll, whose pace a page cannot set.
 */
export function glideTo(
	scroller: HTMLElement,
	target: HTMLElement,
	duration: number,
): Glide {
	const from = scroller.scrollTop
	const goal =
		from +
		target.getBoundingClientRect().top -
		scroller.getBoundingClientRect().top
	if (duration === 0) {
		scroller.scrollTop = goal
		return { stop: () => {} }
	}
	let frame = 0
	const stop = (): void => {
		cancelAnimationFrame(frame)
		scroller.style.scrollSnapType = ''
		for (const type of TAKES_OVER) scroller.removeEventListener(type, stop)
		document.removeEventListener('keydown', stopForKey)
	}
	const stopForKey = (event: KeyboardEvent): void => {
		if (SCROLLING_KEYS.has(event.key)) stop()
	}
	// Snapping would pull every step back to a screen.
	scroller.style.scrollSnapType = 'none'
	for (const type of TAKES_OVER) {
		scroller.addEventListener(type, stop, { passive: true })
	}
	// On the document: the focus may leave the scroller while it moves.
	document.addEventListener('keydown', stopForKey)
	const began = performance.now()
	const step = (now: number): void => {
		const x = Math.min(1, Math.max(0, now - began) / duration)
		scroller.scrollTop = from + (goal - from) * easeInOut(x)
		if (x < 1) frame = requestAnimationFrame(step)
		else stop()
	}
	frame = requestAnimationFrame(step)
	return { stop }
}

const TAKES_OVER = ['wheel', 'touchstart'] as const

/** Not every key: a held Enter repeats after it has started the glide. */
const SCROLLING_KEYS = new Set([
	'ArrowUp',
	'ArrowDown',
	'PageUp',
	'PageDown',
	'Home',
	'End',
	' ',
])

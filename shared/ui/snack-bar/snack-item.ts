import { bindable, DI, INode, resolve } from 'aurelia'

import { DisplayTimer, pageClock, type TimerClock } from './display-timer'
import type { Snack } from './snack'

/**
 * The clock a shown snack's display time runs on: the page's, unless a story
 * registers its own, so a story can move the time itself instead of waiting
 * for it on a runner of unknown speed.
 */
export const ISnackClock = DI.createInterface<TimerClock>('ISnackClock', (x) =>
	x.instance(pageClock),
)

/**
 * At or below this visible fraction of the surface, a swipe has carried the
 * snack out of its place. Scroll snapping is mandatory, so a swipe released
 * past half of the width comes to rest in a gutter, where only the shadow room
 * of the scroller still overlaps the surface; a shorter one snaps back.
 */
export const SWIPED_OUT_RATIO = 0.1

/** The horizontal extent of a box, as `getBoundingClientRect()` gives it. */
export interface HorizontalBox {
	readonly left: number
	readonly right: number
	readonly width: number
}

/** The fraction of `surface`'s width that lies inside `scroller`. */
export function visibleRatio(
	surface: HorizontalBox,
	scroller: HorizontalBox,
): number {
	if (surface.width <= 0) return 0
	const visible =
		Math.min(surface.right, scroller.right) -
		Math.max(surface.left, scroller.left)
	return Math.max(0, visible) / surface.width
}

/** Detail of `snack-leaving`: the exit motion has started; `done` ends with it. */
export interface SnackLeavingDetail {
	readonly done: Promise<void>
}

/**
 * One shown snack: the `Snack` the snack bar shows, as a top-layer popover.
 * It owns what exists only while it is shown: the display timer (a
 * `DisplayTimer`, which waits while the fan holds, hovers over, focuses or
 * swipes the snack) and the swipe that dismisses it.
 *
 * Every dismiss (timer, action, close button, swipe, a caller's handle) goes
 * through `snack.handle.dismiss()`, which the snack bar owns. The bar then
 * stops showing the snack, and Aurelia detaches this item: `detaching` hides
 * the popover and returns the end of the exit motion, which Aurelia awaits
 * before it removes the DOM and unbinds it. `detaching` also dispatches
 * `snack-leaving`, so the bar shows the next snack only after the exit.
 */
export class SnackItem {
	@bindable public snack!: Snack
	@bindable public icons = true
	@bindable public dismissible = false
	@bindable public closeLabel = '閉じる'

	/** The horizontal scroller that holds the surface between two gutters. */
	public swipe!: HTMLElement
	/** The visible snack inside the scroller. */
	public surface!: HTMLElement

	private readonly host = resolve(INode) as HTMLElement
	private readonly timer = new DisplayTimer(
		() => this.snack.handle?.dismiss(),
		resolve(ISnackClock),
	)
	/** The fan touched or scrolled the snack, so a scroll is a swipe. */
	private interacted = false

	public attached(): void {
		this.host.showPopover()
		this.centre()
		this.timer.start(this.snack.durationMs)
	}

	/**
	 * Plays the exit motion. Aurelia removes the DOM once the returned promise
	 * settles (docs.aurelia.io developer-guides/animation/animation, "Return animation
	 * promises from attaching and detaching").
	 */
	public detaching(): Promise<void> {
		window.removeEventListener('pointerup', this.onRelease)
		window.removeEventListener('pointercancel', this.onRelease)
		this.timer.stop()
		try {
			this.host.hidePopover()
		} catch {
			// Already hidden.
		}
		// The exit transitions start with the style change above; reading the
		// animations flushes it. Under reduced motion only a short fade plays.
		const animations = this.host.getAnimations?.() ?? []
		const done = Promise.all(
			animations.map((a) => a.finished.catch(() => {})),
		).then(() => {})
		this.host.dispatchEvent(
			new CustomEvent<SnackLeavingDetail>('snack-leaving', {
				detail: { done },
			}),
		)
		return done
	}

	public onAction(): void {
		this.snack.action?.callback()
		this.snack.handle?.dismiss()
	}

	public onClose(): void {
		this.snack.handle?.dismiss()
	}

	// --- Hold, hover and focus pause ---

	public onPointerEnter(): void {
		this.timer.pause('hovered')
	}

	public onPointerLeave(): void {
		this.timer.resume('hovered')
	}

	/** Esc dismisses the snack the fan has moved focus into. */
	public onKeydown(event: KeyboardEvent): void {
		if (event.key !== 'Escape') return
		this.snack.handle?.dismiss()
	}

	public onFocusIn(): void {
		this.timer.pause('focused')
	}

	/** Focus moving between the snack's own buttons keeps the pause. */
	public onFocusOut(event: FocusEvent): void {
		const to = event.relatedTarget
		if (to instanceof Node && this.surface.contains(to)) return
		this.timer.resume('focused')
	}

	public onPointerDown(): void {
		this.interacted = true
		this.timer.pause('held')
		// A mouse released off the snack sends its pointerup elsewhere, which
		// would leave the timer paused for good; the release is heard on the
		// window instead. (Capturing the pointer would retarget the click away
		// from the snack's buttons.)
		window.addEventListener('pointerup', this.onRelease)
		window.addEventListener('pointercancel', this.onRelease)
	}

	private readonly onRelease = (): void => {
		window.removeEventListener('pointerup', this.onRelease)
		window.removeEventListener('pointercancel', this.onRelease)
		this.onPointerUp()
	}

	public onPointerUp(): void {
		this.timer.resume('held')
	}

	public onWheel(): void {
		this.interacted = true
	}

	// --- Swipe ---

	public onScroll(): void {
		if (!this.interacted) return
		this.timer.pause('scrolling')
	}

	/**
	 * The swipe has come to rest. Resting in a gutter dismisses the snack; at
	 * its place the time that was left runs on. Judged only now, so the snack
	 * is never removed while its own scroll is still moving it.
	 */
	public onScrollEnd(): void {
		if (this.interacted && this.swipedOut()) {
			this.snack.handle?.dismiss()
			return
		}
		this.timer.resume('scrolling')
	}

	// --- Internals ---

	private swipedOut(): boolean {
		if (!this.swipe || !this.surface) return false
		return (
			visibleRatio(
				this.surface.getBoundingClientRect(),
				this.swipe.getBoundingClientRect(),
			) <= SWIPED_OUT_RATIO
		)
	}

	/** Scroll the surface to the middle of the scroller, its resting place. */
	private centre(): void {
		if (!this.swipe || !this.surface) return
		const s = this.surface.getBoundingClientRect()
		const r = this.swipe.getBoundingClientRect()
		this.swipe.scrollLeft += s.left + s.width / 2 - (r.left + r.width / 2)
	}
}

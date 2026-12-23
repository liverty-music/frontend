import { bindable, ILogger, resolve } from 'aurelia'

import { animationsFinished } from '../../lib/dom/animations-finished'

const MAX_RETRY_MS = 5000
const INITIAL_RETRY_MS = 100

/** Numbers the tips, so each coach mark's id is its own. */
let tips = 0

/** Adds `id` to, or takes it from, `el`'s `aria-describedby`, keeping the rest. */
function describedBy(el: HTMLElement, id: string, on: boolean): void {
	const ids = (el.getAttribute('aria-describedby') ?? '')
		.split(/\s+/)
		.filter((token) => token && token !== id)
	if (on) ids.push(id)
	if (ids.length > 0) el.setAttribute('aria-describedby', ids.join(' '))
	else el.removeAttribute('aria-describedby')
}

/**
 * The tutorial of the Welcome demo (`welcome-route`): the tutorial screen over
 * the first concert card of its timetable. The screen that uses it renders it
 * while the tip is due (`if.bind`), and takes it away on `onTap` or
 * `onDismiss`.
 *
 * A tap on the lit target performs the target's own action and closes the tip.
 * A tap elsewhere reaches the page and dismisses it, as Escape does. A tap on
 * the wall only shows the words.
 */
export class CoachMark {
	@bindable public targetSelector = ''
	@bindable public message = ''
	@bindable public onTap?: () => void
	@bindable public onDismiss?: () => void

	/** Set by `ref="overlayEl"` — used to tell target/tooltip taps from outside taps. */
	public overlayEl: HTMLElement | null = null

	public visible = false

	/** The tip's id, which the target names as its description. */
	public readonly messageId = `coach-mark-tip-${++tips}`

	private retryTimer: ReturnType<typeof setTimeout> | null = null
	private currentTarget: HTMLElement | null = null

	private readonly logger = resolve(ILogger).scopeTo('CoachMark')

	public attached(): void {
		this.findAndHighlight()
	}

	/** Fades out with its target still lit, then lets go of it. */
	public detaching(): void | Promise<void> {
		this.stop()
		const overlay = this.overlayEl
		if (!this.visible || !overlay) {
			this.visible = false
			this.clearAnchor()
			return
		}
		this.visible = false
		// What the bindings would write a task later: the fade starts with it.
		const popover = overlay.querySelector<HTMLElement>('[popover]')
		if (popover?.matches?.(':popover-open')) popover.hidePopover()
		return animationsFinished(overlay, { subtree: true }).then(() =>
			this.clearAnchor(),
		)
	}

	public targetSelectorChanged(): void {
		this.findAndHighlight()
	}

	/**
	 * Resolve the target element (with the empty-selector guard and a bounded
	 * retry timer for elements that mount slightly after activation) and anchor
	 * the spotlight to it.
	 */
	private findAndHighlight(elapsed = 0, attempt = 0): void {
		this.cancelRetry()
		this.clearAnchor()
		if (!this.targetSelector) return

		const target = document.querySelector(this.targetSelector)
		if (target instanceof HTMLElement && this.isVisible(target)) {
			this.highlight(target)
			return
		}

		if (elapsed >= MAX_RETRY_MS) {
			this.logger.error('Coach mark target not found after retries', {
				selector: this.targetSelector,
			})
			return
		}

		// Exponential backoff: 100, 200, 400, 800, 1600, then the rest of the
		// window, so the last look happens exactly at MAX_RETRY_MS.
		const delay = Math.min(
			INITIAL_RETRY_MS * 2 ** attempt,
			MAX_RETRY_MS - elapsed,
		)
		this.retryTimer = setTimeout(() => {
			this.findAndHighlight(elapsed + delay, attempt + 1)
		}, delay)
	}

	private highlight(target: HTMLElement): void {
		target.style.setProperty('anchor-name', '--coach-target')
		describedBy(target, this.messageId, true)
		this.currentTarget = target
		this.visible = true
		// Re-arm (idempotent) the outside-tap light-dismiss listener, and Escape
		// for a keyboard or switch user, who has no tap outside.
		document.removeEventListener('pointerdown', this.onOutsidePointerDown, true)
		document.addEventListener('pointerdown', this.onOutsidePointerDown, true)
		target.removeEventListener('click', this.onTargetClick)
		target.addEventListener('click', this.onTargetClick)
		document.removeEventListener('keydown', this.onEscape, true)
		document.addEventListener('keydown', this.onEscape, true)
	}

	/** Escape closes the coach mark, as a tap outside it does. */
	private readonly onEscape = (e: KeyboardEvent): void => {
		if (e.key !== 'Escape') return
		this.close(this.onDismiss)
	}

	/** Stops looking and listening; a tap or a key closes the mark only once. */
	private stop(): void {
		this.cancelRetry()
		document.removeEventListener('pointerdown', this.onOutsidePointerDown, true)
		document.removeEventListener('keydown', this.onEscape, true)
		this.currentTarget?.removeEventListener('click', this.onTargetClick)
	}

	private close(tellScreen: (() => void) | undefined): void {
		this.stop()
		tellScreen?.()
	}

	/** A tap outside the target and the wall dismisses, and reaches the page. */
	private readonly onOutsidePointerDown = (e: PointerEvent): void => {
		const target = e.target as Node | null
		if (!target) return
		if (this.overlayEl?.contains(target)) return
		if (this.currentTarget?.contains(target)) return
		this.close(this.onDismiss)
	}

	private readonly onTargetClick = (): void => {
		this.close(this.onTap)
	}

	private clearAnchor(): void {
		if (this.currentTarget) {
			this.currentTarget.style.removeProperty('anchor-name')
			describedBy(this.currentTarget, this.messageId, false)
			this.currentTarget = null
		}
	}

	/** Reject invisible elements (e.g., inside closed popovers with 0×0 rect). */
	private isVisible(el: HTMLElement): boolean {
		const rect = el.getBoundingClientRect()
		return rect.width > 0 && rect.height > 0
	}

	private cancelRetry(): void {
		if (this.retryTimer) {
			clearTimeout(this.retryTimer)
			this.retryTimer = null
		}
	}
}

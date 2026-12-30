import { bindable, INode, resolve } from 'aurelia'

import { quietPeriod } from '../../lib/dom/quiet-period'
import { IAnimationPreference } from '../../services/animation-preference'
import { IBottomSheetTracker } from '../../services/bottom-sheet-tracker'

/**
 * How long a dismiss scroll may stay silent (no `scroll` event while the page
 * renders) before the close is finished without a `scrollend`. The wait is only
 * a safety net for a `scrollend` that never comes (a scroll that moves nothing,
 * a sheet removed mid-scroll), so the period is long: a busy page can go quiet
 * for longer than a short one while the sheet is still moving.
 */
const SCROLL_QUIET_MS = 1500

/**
 * Bottom-sheet primitive built on the web.dev `navigation-drawer` pattern
 * (non-modal `popover` + scroll-snap dismiss), adapted to a vertical sheet.
 *
 * Dismiss is the scroll: a swipe (or a programmatic/tap/ESC close) scrolls the
 * container to the top snap stop (the dismiss zone); an `IntersectionObserver`
 * on the sheet body is the single source of truth and fires `hidePopover()`
 * only once the body has left the viewport. Because nothing commits a close
 * mid-gesture and there is no fixed-duration exit fade competing with the
 * scroll, reversing the gesture is honoured (no bounce-back) and the background
 * is interactive during the close (no operation lock).
 */
export class BottomSheet {
	@bindable public open = false
	@bindable public dismissable = true
	@bindable public ariaLabel = ''
	// Plain-text heading shown below the handle bar; it also names the sheet.
	@bindable public heading = ''
	// The consumer keeps a history entry for this sheet, and going back over it
	// closes the sheet: the sheet then watches for no close request of its own.
	@bindable public ownsHistory = false

	// Unique per instance, so two sheets on one screen never share the id the
	// dialog's aria-labelledby points at.
	private static nextId = 0
	public readonly headingId = `bottom-sheet-heading-${++BottomSheet.nextId}`

	private readonly host = resolve(INode) as HTMLElement
	// App-wide record of open sheets; the shell hides the FAB while any is open.
	private readonly tracker = resolve(IBottomSheetTracker)
	private readonly animation = resolve(IAnimationPreference)
	private popoverEl!: HTMLElement
	private scrollArea!: HTMLElement
	private sheetBody!: HTMLElement

	// True while the popover is shown; guards double show/close.
	private showing = false

	// True once the sheet has settled on .sheet-body. Suppresses dismiss signals
	// during the open transition so the initial re-snap cannot auto-close it.
	private settled = false

	// True once the user has actually touched the scroll area since this sheet
	// opened. A swipe-dismiss is BY DEFINITION a user gesture, so the observer
	// may only act on one after this is set. Without it, a scroll the engine
	// performs on its own is indistinguishable from a swipe — see
	// `updateVisibility`.
	private userInteracted = false

	// True while a close is in flight (scroll-to-closed underway).
	private dismissing = false

	// Distinguishes a programmatic close (parent toggled `open`) — which does NOT
	// emit `sheet-closed` — from a user dismiss (swipe / tap / ESC / Android back)
	// which MUST notify the parent.
	private programmaticClose = false

	// IntersectionObserver on the sheet body: the single dismiss source of truth.
	private io: IntersectionObserver | null = null

	// Input that counts as the user touching the sheet. Pointer covers mouse,
	// touch and pen; `touchstart` is kept for engines that fire it without a
	// preceding `pointerdown`.
	private static readonly INTERACTION_EVENTS = [
		'pointerdown',
		'touchstart',
		'wheel',
		'keydown',
	] as const

	// Installed listener, retained so it can be removed on close.
	private markInteracted: (() => void) | undefined

	// Background elements the CE made `inert` while open (restored on close).
	private inerted: HTMLElement[] = []

	// Element focused before the sheet opened; focus is restored to it on close.
	private previouslyFocused: HTMLElement | null = null

	// Smooth scroll-to-closed watchers (settle detection).
	private quietWait: { cancel(): void } | undefined
	private scrollEndHandler: (() => void) | undefined
	private scrollMovedHandler: (() => void) | undefined

	public openChanged(isOpen: boolean): void {
		if (isOpen) {
			this.show()
		} else {
			// Parent toggled `open` off → programmatic close.
			this.startDismiss(true)
		}
	}

	/**
	 * A sheet that becomes dismissable may already be off the screen (swiped away
	 * while it had to be answered); a fresh observer reports where the body is.
	 */
	public dismissableChanged(isDismissable: boolean): void {
		if (isDismissable && this.showing && !this.dismissing) this.armObserver()
	}

	public attached(): void {
		this.applyAriaLabel()
		// `open` may have been bound `true` before the popover ref was wired;
		// showPopover() then threw and was swallowed. Retry now.
		if (this.open) {
			this.show()
		}
	}

	public ariaLabelChanged(): void {
		this.applyAriaLabel()
	}

	public headingChanged(): void {
		this.applyAriaLabel()
	}

	public detaching(): void {
		// Programmatic teardown — do not emit `sheet-closed`.
		this.teardown()
	}

	/** Undo everything `show()` did, without telling the parent anything. */
	private teardown(): void {
		this.clearScrollWatch()
		this.clearInteractionWatch()
		this.io?.disconnect()
		this.io = null
		this.removeKeydown()
		this.tracker.releaseScreen(this)
		this.hide()
		this.showing = false
		this.tracker.closed(this)
	}

	/** Tap on the dimmed area above the sheet body closes a dismissable sheet. */
	public onDismissZoneClick(): void {
		if (!this.dismissable) return
		this.startDismiss(false)
	}

	/**
	 * IntersectionObserver core, split out so it is unit-testable without a real
	 * observer. `ratio` is the sheet body's visible fraction: ~1 when the sheet
	 * is open (settled on the body), ~0 when it has scrolled off to the dismiss
	 * zone.
	 */
	public updateVisibility(ratio: number): void {
		if (!this.showing) return
		if (ratio >= 0.9) {
			// Sheet body fully visible → release the just-opened guard.
			this.settled = true
			return
		}
		// Body has left the viewport. Two conditions must hold before that counts
		// as a dismiss:
		//
		//   `settled`        — the sheet reached the body at least once, so the
		//                      initial snap during open is not read as a close.
		//   `userInteracted` — a human scrolled. A swipe-dismiss is a gesture;
		//                      a scroll the engine performed on its own is not.
		//
		// `settled` alone is not enough, and that was the "flash then close"
		// defect on WebKit (issue #540, reopened by this guard): the
		// `initial-snap` keyframe suppresses the dismiss-zone snap point for
		// 0.01s so the browser lands on the body, and when that animation ends
		// the snap point returns and WebKit RE-SNAPS. By then the body has been
		// fully visible, so `settled` is already true, and the engine's own
		// scroll away from the body satisfied the old condition — the sheet shut
		// itself roughly 400ms after opening, without anyone touching it.
		//
		// Gating on interaction fixes it by meaning rather than by timing: no
		// delay to tune, and nothing that breaks when the animation duration or
		// the engine's re-snap scheduling changes.
		//
		// The other close paths do not come through here — tap-outside, ESC and
		// a programmatic close all run `startDismiss()`, which finalizes from
		// its own scroll watcher.
		if (
			this.dismissable &&
			this.settled &&
			this.userInteracted &&
			ratio <= 0.1
		) {
			this.finalizeClose()
		}
	}

	/** Show the popover and set up focus-trap, background inert, and observers. */
	private show(): void {
		if (!this.popoverEl) return
		if (this.showing) {
			if (!this.dismissing) return
			// Asked open again while sliding away: drop that close and open afresh.
			this.teardown()
			this.restoreFocus()
		}
		try {
			this.settled = false
			this.userInteracted = false
			this.dismissing = false
			this.programmaticClose = false
			// Before showPopover(): showing the dialog moves focus into it, so
			// reading the active element afterwards would remember the dialog.
			this.previouslyFocused =
				(document.activeElement as HTMLElement | null) ?? null
			this.popoverEl.showPopover()
			// showPopover() leaves `open` unset, and Stripe.js looks for
			// `dialog[open]` to decide whether its 3D Secure window must enter the
			// top layer. Without it the window opens behind the sheet, out of
			// reach. Set after showPopover(), which older engines refuse on a
			// dialog that is already open.
			this.popoverEl.setAttribute('open', '')
			this.showing = true
			this.tracker.opened(this)
			this.tracker.takeScreen(this)
			this.armObserver()
			this.armInteractionWatch()
			this.addKeydown()
			this.focusSheet()
		} catch {
			// Pre-attach: popover ref not resolved / not connected. attached() retries.
		}
	}

	/**
	 * Begin a dismiss: scroll to the top (dismiss zone) snap stop. The
	 * IntersectionObserver (or the settle watcher) hides the popover once the
	 * body is off-screen.
	 */
	private startDismiss(programmatic: boolean): void {
		if (!this.showing || this.dismissing) return
		this.dismissing = true
		this.programmaticClose = programmatic
		// Lift inert as the close begins so the background is interactive during
		// the dismiss scroll (removes the prior during-close operation lock).
		this.tracker.releaseScreen(this)
		// The sheet stays in the top layer until it has slid away: let taps
		// through it, or the page it just released would not receive them.
		this.popoverEl?.setAttribute('data-closing', '')
		// Those taps may ask for this sheet again, so the first touch on the page
		// ends the close before its click reaches the parent.
		document.addEventListener('pointerdown', this.onPagePointerDown, true)
		this.scrollToClosed()
	}

	private scrollToClosed(): void {
		if (!this.scrollArea) {
			this.finalizeClose()
			return
		}
		if (this.animation.reducedMotion) {
			this.scrollArea.scrollTop = 0
			this.finalizeClose()
			return
		}
		// Smooth scroll: finalize when it settles. `scrollend` ends the wait. A
		// quiet period stands in where it never comes (a scroll that moves
		// nothing because the sheet is already at the top, or a sheet removed
		// mid-scroll). Every `scroll` event restarts it, so a scroll that outlasts
		// it on a busy page is not cut short: a fixed timer from the start closed
		// the sheet while it was on screen.
		const finish = (): void => {
			this.clearScrollWatch()
			if (this.dismissing) this.finalizeClose()
		}
		// A `scrollend` counts only when the sheet stands at the closed stop.
		// Chromium can deliver the opening snap's `scrollend` after the close
		// has begun (a tap soon after the sheet opened), before this scroll
		// has moved: finishing on it hid the sheet while fully on screen.
		const ended = (): void => {
			if ((this.scrollArea?.scrollTop ?? 0) < 1) finish()
		}
		const wait = quietPeriod(SCROLL_QUIET_MS, finish)
		this.quietWait = wait
		this.scrollEndHandler = ended
		this.scrollMovedHandler = wait.restart
		this.scrollArea.addEventListener('scrollend', ended)
		this.scrollArea.addEventListener('scroll', wait.restart)
		wait.restart()
		try {
			this.scrollArea.scrollTo({ top: 0, behavior: 'smooth' })
		} catch {
			this.scrollArea.scrollTop = 0
		}
	}

	/** Complete the close: hide, restore focus, sync `open`, and notify parent. */
	private finalizeClose(): void {
		if (!this.showing) return
		this.showing = false
		this.settled = false
		this.userInteracted = false
		this.dismissing = false
		this.clearScrollWatch()
		this.clearInteractionWatch()
		this.io?.disconnect()
		this.io = null
		this.removeKeydown()
		this.tracker.releaseScreen(this)
		const emit = !this.programmaticClose
		this.programmaticClose = false
		this.hide()
		this.tracker.closed(this)
		this.restoreFocus()
		if (this.open) {
			this.open = false
		}
		if (emit) {
			this.emitClosed()
		}
		this.emitHidden()
	}

	private hide(): void {
		this.popoverEl?.removeAttribute('open')
		try {
			this.popoverEl?.hidePopover()
		} catch {
			// Already hidden or not in DOM.
		}
		// Only once hidden: removing it first takes a must-answer sheet's
		// dismiss stop away, and it snaps back into view for a frame.
		this.popoverEl?.removeAttribute('data-closing')
	}

	/**
	 * Record the first real user interaction with the scroll area. Listeners are
	 * passive and `once` — this only ever needs to latch, never to track.
	 *
	 * `keydown` is included because the scroll area is focusable and a sheet can
	 * be scrolled with the keyboard; that is a user action like any other.
	 */
	private armInteractionWatch(): void {
		if (!this.scrollArea) return
		this.clearInteractionWatch()
		const mark = (): void => {
			this.userInteracted = true
		}
		this.markInteracted = mark
		for (const type of BottomSheet.INTERACTION_EVENTS) {
			this.scrollArea.addEventListener(type, mark, {
				passive: true,
				once: true,
			})
		}
	}

	private clearInteractionWatch(): void {
		if (!this.markInteracted || !this.scrollArea) return
		for (const type of BottomSheet.INTERACTION_EVENTS) {
			this.scrollArea.removeEventListener(type, this.markInteracted)
		}
		this.markInteracted = undefined
	}

	private armObserver(): void {
		if (!this.sheetBody) return
		this.io?.disconnect()
		this.io = new IntersectionObserver(this.onIntersect, {
			threshold: [0, 0.1, 0.9, 1],
		})
		this.io.observe(this.sheetBody)
	}

	private readonly onIntersect = (
		entries: IntersectionObserverEntry[],
	): void => {
		const last = entries[entries.length - 1]
		if (last) this.updateVisibility(last.intersectionRatio)
	}

	/**
	 * Make everything except the popover subtree `inert`, so focus and assistive
	 * technology are confined to the sheet while it is open. Walks up from the
	 * popover, inerting the siblings at each ancestor level — this works even
	 * though the popover is nested deep in the component tree.
	 *
	 * An element marked `data-over-sheets` stays interactive: the app shell's
	 * snack bar, whose snacks show above an open sheet and whose action (an
	 * undo of what the fan just did in the sheet) must stay pressable, and a
	 * `<confirm-dialog>`, which is asked over the sheet and whose buttons would
	 * otherwise be inert with it.
	 *
	 * Called by the tracker, which gives the screen to the sheet on top.
	 */
	public inertBackground(): void {
		if (!this.popoverEl || typeof document === 'undefined') return
		const body = document.body
		let node: HTMLElement | null = this.popoverEl
		while (node && node !== body && node.parentElement) {
			const parent = node.parentElement
			for (const sib of Array.from(parent.children)) {
				if (
					sib !== node &&
					sib instanceof HTMLElement &&
					!sib.inert &&
					!sib.hasAttribute('data-over-sheets')
				) {
					sib.inert = true
					this.inerted.push(sib)
				}
			}
			node = parent
		}
	}

	public restoreBackground(): void {
		for (const el of this.inerted) {
			el.inert = false
		}
		this.inerted = []
	}

	private focusSheet(): void {
		this.sheetBody?.focus?.()
	}

	private restoreFocus(): void {
		this.previouslyFocused?.focus?.()
		this.previouslyFocused = null
	}

	public get takesCloseRequest(): boolean {
		return !this.ownsHistory
	}

	public closeRequested(): void {
		if (this.dismissable) this.startDismiss(false)
	}

	private readonly onKeydown = (e: KeyboardEvent): void => {
		// Escape and Tab belong to the sheet on top alone.
		if (!this.showing || !this.tracker.isOnTop(this)) return
		if (e.key === 'Escape') {
			// A popover="manual" does not emit a native close request; handle ESC.
			e.preventDefault()
			if (this.dismissable) this.startDismiss(false)
			return
		}
		if (e.key === 'Tab') {
			this.trapTab(e)
		}
	}

	private addKeydown(): void {
		if (typeof document !== 'undefined') {
			document.addEventListener('keydown', this.onKeydown)
		}
	}

	private removeKeydown(): void {
		if (typeof document !== 'undefined') {
			document.removeEventListener('keydown', this.onKeydown)
		}
	}

	/**
	 * Wrap Tab focus within the popover (a popover has no native focus trap).
	 * Only rendered controls count: a control in a hidden subtree (a closed
	 * `<dialog>` in the sheet, such as a confirm-dialog) matches the selector
	 * but cannot take focus, and as the first or last candidate it would
	 * break the wrap.
	 */
	private trapTab(e: KeyboardEvent): void {
		if (!this.popoverEl) return
		const focusable = Array.from(
			this.popoverEl.querySelectorAll<HTMLElement>(
				'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
			),
		).filter((el) => el.checkVisibility?.() ?? true)
		if (focusable.length === 0) {
			e.preventDefault()
			this.focusSheet()
			return
		}
		const first = focusable[0]
		const last = focusable[focusable.length - 1]
		const active = document.activeElement
		if (e.shiftKey && active === first) {
			e.preventDefault()
			last.focus()
		} else if (!e.shiftKey && active === last) {
			e.preventDefault()
			first.focus()
		}
	}

	private readonly onPagePointerDown = (): void => {
		// The fan is touching something else: do not pull the focus back.
		this.previouslyFocused = null
		this.finalizeClose()
	}

	private clearScrollWatch(): void {
		document.removeEventListener('pointerdown', this.onPagePointerDown, true)
		this.quietWait?.cancel()
		this.quietWait = undefined
		if (this.scrollEndHandler && this.scrollArea) {
			this.scrollArea.removeEventListener('scrollend', this.scrollEndHandler)
		}
		if (this.scrollMovedHandler && this.scrollArea) {
			this.scrollArea.removeEventListener('scroll', this.scrollMovedHandler)
		}
		this.scrollEndHandler = undefined
		this.scrollMovedHandler = undefined
	}

	private emitClosed(): void {
		this.host.dispatchEvent(new CustomEvent('sheet-closed', { bubbles: true }))
	}

	/**
	 * The sheet has finished closing, by a dismiss or by the parent: it is
	 * hidden, its inert is lifted and focus is restored. A parent that opens
	 * another sheet next waits for this, not for `open` to turn false.
	 */
	private emitHidden(): void {
		this.host.dispatchEvent(new CustomEvent('sheet-hidden', { bubbles: true }))
	}

	/**
	 * Name the popover host. A sheet with a heading is named by it
	 * (`aria-labelledby`); one without is named by the `ariaLabel` bindable
	 * (`aria-label="..."` / `aria-label.bind="..."`) or by the
	 * `t="[aria-label]..."` i18n attribute, which sets `aria-label` on the host
	 * element, so fall back to reading it off the host when the bindable is
	 * empty.
	 */
	private applyAriaLabel(): void {
		if (!this.popoverEl) return
		if (this.heading) {
			this.popoverEl.setAttribute('aria-labelledby', this.headingId)
			this.popoverEl.removeAttribute('aria-label')
			return
		}
		this.popoverEl.removeAttribute('aria-labelledby')
		const label = this.ariaLabel || this.host.getAttribute('aria-label') || ''
		if (label) {
			this.popoverEl.setAttribute('aria-label', label)
		}
	}
}

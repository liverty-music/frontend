import { IRouterEvents } from '@aurelia/router'
import { type IDisposable, ISignaler, resolve } from 'aurelia'

import {
	ACTION_MENU_SIGNAL,
	IActionMenuService,
	type MenuAction,
} from '../../services/action-menu-service'
import { IGuideService } from '../../services/guide-service'
import { type ThumbArc, thumbArc } from './thumb-arc'

/**
 * Global thumb-zone action launcher. A single instance is mounted by the app
 * shell and binds to `IActionMenuService.actions` (contributed per route). The FAB
 * sits in the bottom navigation bar's centre notch, and its actions unfold
 * along an arc that follows the dominant thumb's sweep. The
 * collapsed FAB is a disclosure control (`aria-expanded` + `aria-controls`),
 * NOT an ARIA menu (design D5); the expanded panel is a top-layer
 * `popover="auto"` so Escape + light-dismiss come for free.
 *
 * The FAB itself is a `popover="manual"` shown on attach so it floats in the
 * browser top layer rather than competing on `z-index` — matching the app's
 * established overlay convention (snack-bar / bottom-sheet).
 */
export class ActionMenu {
	public readonly actionMenu = resolve(IActionMenuService)
	public viewportWidth = 0

	private readonly signaler = resolve(ISignaler)
	private readonly routerEvents = resolve(IRouterEvents)
	private readonly guide = resolve(IGuideService)
	private navigationSub: IDisposable | null = null

	public isOpen = false

	private fabButton!: HTMLButtonElement
	private panel!: HTMLElement
	/**
	 * Suppresses the return-focus-to-FAB when a command closes the panel to open
	 * another surface (the sheet must keep focus). Reset in the toggle handler.
	 */
	private suppressRefocus = false

	private readonly onResize = (): void => this.measure()

	public attached(): void {
		this.measure()
		// The screen may turn while the panel is open.
		window.addEventListener('resize', this.onResize)
		// Promote the collapsed FAB into the top layer. showPopover throws if it
		// is already shown (defensive re-entry) — ignore that.
		try {
			this.fabButton.showPopover()
		} catch {
			// Already shown.
		}
		// The launcher stays mounted between the tab pages (each ends with the
		// Settings item), so a route change collapses an open arc here rather
		// than by tearing the launcher down.
		this.navigationSub = this.routerEvents.subscribe(
			'au:router:navigation-start',
			() => this.collapse(),
		)
	}

	public detaching(): void {
		window.removeEventListener('resize', this.onResize)
		this.navigationSub?.dispose()
		this.navigationSub = null
		// The panel's `toggle` event is dispatched asynchronously, after the
		// `toggle.trigger` binding is gone, and the shell's `if.bind` reuses this
		// view model on the next route with actions. Collapse the state here so
		// the FAB always comes back collapsed.
		this.isOpen = false
		// Close both popovers before teardown so an open panel is not torn out of
		// the top layer with focus stranded (e.g. a programmatic navigation while
		// the panel is expanded).
		try {
			this.panel.hidePopover()
		} catch {
			// Already hidden.
		}
		try {
			this.fabButton.hidePopover()
		} catch {
			// Already hidden.
		}
	}

	/** The items' places, for the menu's length, the hand and the screen. */
	public get arc(): ThumbArc {
		return thumbArc(
			this.actionMenu.actions.length,
			this.viewportWidth,
			this.actionMenu.handed,
		)
	}

	/** The screen's width, which the arc's bend depends on. */
	public measure(): void {
		this.viewportWidth = window.innerWidth
	}

	/** Keep `isOpen` and focus in sync with the panel's native open/close. */
	public onPanelToggle(event: ToggleEvent): void {
		const open = event.newState === 'open'
		this.isOpen = open
		if (open) {
			// Opening the menu uses the Concerts view's guide moment, which
			// points at this button.
			if (this.guide.current === 'concerts.filter') {
				this.guide.acted('concerts.filter')
			}
			// The panel entered the top layer above the FAB; re-show the FAB so it
			// sits above the panel's scrim and stays the visible, tappable close
			// control. Hiding a manual popover leaves the auto panel open.
			try {
				this.fabButton.hidePopover()
				this.fabButton.showPopover()
			} catch {
				// Not shown (detached).
			}
			// Focus stays on the FAB, now the close control (M3 FAB menu; the
			// disclosure pattern). Showing the panel, a dialog, moved focus into
			// it, and re-showing the FAB took it off the FAB; the panel's items
			// come next in the focus order, since a popover follows the button
			// that opened it.
			this.fabButton.focus()
			// Re-read every item's isOn() (e.g. the filter's active state may have
			// changed while the panel was closed).
			this.signaler.dispatchSignal(ACTION_MENU_SIGNAL)
		} else if (this.suppressRefocus) {
			this.suppressRefocus = false
		} else {
			// Esc / light-dismiss / FAB re-tap → return focus to the FAB.
			this.fabButton.focus()
		}
	}

	/** Close an open arc without pulling focus back to the FAB. */
	private collapse(): void {
		if (!this.isOpen) return
		this.suppressRefocus = true
		try {
			this.panel.hidePopover()
		} catch {
			this.suppressRefocus = false
		}
	}

	/** A tap on the scrim closes the arc and nothing else. */
	public dismiss(): void {
		try {
			this.panel.hidePopover()
		} catch {
			// Already hidden.
		}
	}

	public onAction(action: MenuAction): void {
		if (action.kind === 'command') {
			// A command opens another surface; close the panel so only one overlay
			// is active, and let that surface keep focus (don't yank it back).
			this.suppressRefocus = true
			try {
				this.panel.hidePopover()
			} catch {
				this.suppressRefocus = false
			}
		}
		try {
			action.invoke()
		} finally {
			// A toggle mutates state in place (the panel stays open); re-read the
			// aria-pressed / data-active bindings. In `finally` so the UI still
			// reflects the flip even if invoke() throws after mutating state.
			if (action.kind === 'toggle') {
				this.signaler.dispatchSignal(ACTION_MENU_SIGNAL)
			}
		}
	}

	/** `aria-pressed` value for toggle items only (commands get no pressed state). */
	public isPressed(action: MenuAction): boolean {
		return action.kind === 'toggle' && (action.isOn?.() ?? false)
	}

	/** `data-active` visual indicator — toggle on-state or a command's active hint. */
	public isActive(action: MenuAction): boolean {
		return action.isOn?.() ?? false
	}
}

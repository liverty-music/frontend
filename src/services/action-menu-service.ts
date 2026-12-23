import { DI, observable } from 'aurelia'

import {
	type Handedness,
	loadHanded,
	saveHanded,
} from '../adapter/storage/fab-preference-storage'

export type { Handedness }

/**
 * Signal name for the `& signal` binding behavior on the launcher's toggle/active
 * bindings. An action's `isOn()` reads route state through a closure that Aurelia
 * cannot observe from the `<action-menu>` binding context; dispatching this signal
 * (on panel-open and after a toggle) forces those bindings to re-read `isOn()`.
 */
export const ACTION_MENU_SIGNAL = 'action-menu:state'

/**
 * A single launcher action. Every action carries a text label (labels are
 * mandatory — no icon-only items) alongside its icon.
 *
 * - `command`: a one-shot action (opens a sheet, switches view). On tap the
 *   launcher panel closes so at most one overlay is active. `isOn` is optional
 *   and, when present, drives a `data-active` visual indicator (e.g. the filter
 *   item lighting up while a filter is applied) — NOT an `aria-pressed` state.
 * - `toggle`: an inline persistent on/off control (the beam effect). `isOn`
 *   reflects the current state to assistive technology via `aria-pressed`; the
 *   panel stays open on tap.
 */
export interface MenuAction {
	/** Stable id, unique within a single owner's set. */
	id: string
	/** i18n key for the visible text label. */
	labelKey: string
	/** `svg-icon` name. */
	icon: string
	kind: 'command' | 'toggle'
	/** Current on-state (toggle) or active indicator (command). */
	isOn?: () => boolean
	/** Perform the action. Any return value is ignored. */
	invoke: () => void
}

/**
 * Shared factory for the per-page "help" launcher action, so its id / label /
 * icon are defined once rather than copy-pasted at each contributing route
 * (discovery, timetable, my-artists). `invoke` opens that page's help sheet.
 */
export function helpAction(invoke: () => void): MenuAction {
	return {
		id: 'help',
		labelKey: 'actionMenu.help',
		icon: 'help-circle',
		kind: 'command',
		invoke,
	}
}

/**
 * Factory for the 「ホーム画面に追加」 item the shell puts before Settings on the
 * tab pages while the fan is offered installing. `invoke` starts installing.
 */
export function addToHomeScreenAction(invoke: () => void): MenuAction {
	return {
		id: 'add-to-home-screen',
		labelKey: 'actionMenu.addToHomeScreen',
		icon: 'add-to-home',
		kind: 'command',
		invoke,
	}
}

/**
 * Factory for the Settings item the shell appends to the launcher on the four
 * tab pages, as the item farthest from the FAB (see
 * {@link ActionMenuService.setTrailing}). `invoke` displays the Settings route.
 */
export function settingsAction(invoke: () => void): MenuAction {
	return {
		id: 'settings',
		labelKey: 'actionMenu.settings',
		icon: 'settings',
		kind: 'command',
		invoke,
	}
}

export const IActionMenuService = DI.createInterface<IActionMenuService>(
	'IActionMenuService',
	(x) => x.singleton(ActionMenuService),
)

export interface IActionMenuService extends ActionMenuService {}

/**
 * Registry backing the global `<action-menu>` launcher. Routes contribute their
 * contextual actions on activation and dispose them on deactivation, so the
 * launcher's contents adapt per page. Modeled on the snack-bar precedent (a DI
 * singleton owned by the shell, rendering-decoupled from the routes that drive
 * it) — see design.md D1.
 */
export class ActionMenuService {
	/**
	 * Flattened, ordered action list bound by `<action-menu>`. Reassigned (not
	 * mutated in place) on every register/dispose so Aurelia's observation
	 * re-renders the panel and the FAB visibility gate (`actions.length`).
	 */
	@observable public actions: MenuAction[] = []

	/** Persisted side the action arc opens to; mirrors the beam-preference pattern (D6). */
	@observable public handed: Handedness = loadHanded()

	/**
	 * Owner-keyed action sets. A re-register by the same owner REPLACES that
	 * owner's set (idempotent), so a within-route mode change never accumulates
	 * or duplicates items. `Map` preserves owner insertion order, keeping the
	 * flattened order stable across a single owner's re-registrations (D2).
	 */
	private readonly byOwner = new Map<object, MenuAction[]>()

	/**
	 * The shell-owned item after every route set (Settings on the tab pages),
	 * or null. Kept apart from `byOwner` so a route re-registering its set can
	 * never move it off the end.
	 */
	private trailing: readonly MenuAction[] = []

	/**
	 * Owners currently hiding the launcher (My Artists in edit mode). While any
	 * is present `actions` is empty, so the FAB and the nav-bar notch go away.
	 */
	private readonly hiders = new Set<object>()

	/**
	 * Contribute `actions` for `owner`, returning a disposer. Calling `register`
	 * again for the same owner replaces its previous set. The disposer removes
	 * the owner's set and is idempotent — routes push it onto their
	 * `subscriptions` and call it in `detaching()`, mirroring the listener
	 * lifetime discipline enforced elsewhere in the codebase.
	 */
	public register(owner: object, actions: MenuAction[]): () => void {
		this.byOwner.set(owner, actions)
		this.rebuild()
		return () => {
			if (this.byOwner.delete(owner)) {
				this.rebuild()
			}
		}
	}

	/**
	 * Set or clear the items that always come last, after every route's set,
	 * in the order given. The shell sets Settings, preceded by the install item
	 * while the fan is offered installing, on the tab pages and clears them
	 * elsewhere.
	 */
	public setTrailing(actions: MenuAction | readonly MenuAction[] | null): void {
		this.trailing =
			actions === null ? [] : Array.isArray(actions) ? actions : [actions]
		this.rebuild()
	}

	/**
	 * Hide the launcher for `owner` until the returned disposer is called. The
	 * disposer is idempotent; the launcher shows again once no owner hides it.
	 */
	public hide(owner: object): () => void {
		this.hiders.add(owner)
		this.rebuild()
		return () => {
			if (this.hiders.delete(owner)) {
				this.rebuild()
			}
		}
	}

	/** Whether the action arc opens to the left (left-handed mode). */
	public get isLeftHanded(): boolean {
		return this.handed === 'left'
	}

	/** Flip the arc between right- and left-handed and persist it. */
	public toggleHanded(): void {
		this.setHanded(this.handed === 'left' ? 'right' : 'left')
	}

	/** Set the handedness explicitly and persist it via the storage adapter. */
	public setHanded(handed: Handedness): void {
		this.handed = handed
		saveHanded(handed)
	}

	private rebuild(): void {
		if (this.hiders.size > 0) {
			this.actions = []
			return
		}
		const next: MenuAction[] = []
		for (const set of this.byOwner.values()) {
			next.push(...set)
		}
		next.push(...this.trailing)
		this.actions = next
	}
}

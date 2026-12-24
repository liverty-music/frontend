import { I18N } from '@aurelia/i18n'
import { ICurrentRoute, IRouter, IRouterEvents } from '@aurelia/router'
import { tasksSettled } from '@aurelia/runtime'
import {
	bindable,
	computed,
	type IDisposable,
	IEventAggregator,
	ILogger,
	lazy,
	resolve,
} from 'aurelia'

import { Snack } from '../../../shared/ui/snack-bar/snack'
import type { ShellRouteData } from '../../app-shell'
import { IActionMenuService } from '../../services/action-menu-service'
import { IScreenTransition } from '../../services/screen-transition'
import { ITimetableReadinessService } from '../../services/timetable-readiness-service'
import type { NavTab } from './bottom-nav-tab/bottom-nav-tab'

/**
 * The bottom navigation bar. The shell gives it the tabs, taken from its route
 * table (`tabs` in app-shell.ts) and not from the router's navigation model:
 * the model leaves out a route whose component is loaded on demand. A tab's
 * `data-nav` is its route id (the screen's name, e.g. `timetable`). The
 * highlighted tab is the displayed route, or the one its `data.section` names
 * (the concert page belongs to Timetable).
 *
 * The bar keeps a centre slot for the FAB between the second and third tabs on
 * every route, so the tabs never move; it cuts a notch around the FAB while the
 * FAB is shown (the shell shows it when the route contributes actions).
 *
 * During onboarding the Timetable tab leads to Discovery until the timetable is
 * ready, and says how far it is.
 */
export class BottomNavBar {
	@bindable public tabs: readonly NavTab[] = []

	// The router's record of the displayed route, updated only when a navigation
	// completes: one that is cancelled or fails never touches the highlight.
	private readonly currentRoute = resolve(ICurrentRoute)
	private readonly router = resolve(IRouter)
	private readonly routerEvents = resolve(IRouterEvents)
	private readonly screenTransition = resolve(IScreenTransition)
	public readonly actionMenu = resolve(IActionMenuService)
	private readonly logger = resolve(ILogger).scopeTo('BottomNavBar')
	private readonly i18n = resolve(I18N)
	private readonly ea = resolve(IEventAggregator)
	// Built on the first tap of the Timetable tab, not with the bar.
	private readonly timetable = resolve(lazy(ITimetableReadinessService))
	private navigationStart: IDisposable | null = null
	/**
	 * Counts what the fan did: a tab tap, a navigation, an opened `auto`
	 * popover (the action menu). A held tap acts only if nothing came after it.
	 */
	private moves = 0

	/**
	 * Route id of the tab the fan has just tapped to open, or empty. Its icon
	 * hops once the route shows; a route reached another way sets none.
	 */
	public justSelected = ''

	public binding(): void {
		this.navigationStart = this.routerEvents.subscribe(
			'au:router:navigation-start',
			() => this.moves++,
		)
		// `toggle` does not bubble; bottom sheets and snack bars are `manual`.
		document.addEventListener('toggle', this.onToggle, true)
	}

	public unbinding(): void {
		this.navigationStart?.dispose()
		this.navigationStart = null
		document.removeEventListener('toggle', this.onToggle, true)
	}

	/** Whether the tab's own route is displayed. */
	private isDisplayed(tab: NavTab): boolean {
		return this.currentRoute.parameterInformation[0]?.config?.id === tab.id
	}

	/** Whether the displayed route is the tab's own or belongs to its section. */
	@computed
	public isHighlighted(tab: NavTab): boolean {
		const data = this.currentRoute.parameterInformation[0]?.config?.data as
			ShellRouteData | undefined
		return this.isDisplayed(tab) || data?.section === tab.id
	}

	private readonly onToggle = (event: Event): void => {
		const { target } = event
		if (
			(event as ToggleEvent).newState === 'open' &&
			target instanceof Element &&
			target.getAttribute('popover') === 'auto'
		) {
			this.moves++
		}
	}

	/**
	 * A tab was tapped. The route change runs inside a View Transition of the
	 * tab kind (`IScreenTransition`), so the old route fades out and then the
	 * new one fades in while the bar and the page header, which carry their own
	 * transition names, stay put (global.css). Bound in the capture
	 * phase, so it runs before the router's own `href` click handler on the
	 * same link, which it then stops; the link keeps the router's URL for a
	 * modified or non-primary click, which is left to the router and the
	 * browser (a new tab or window).
	 *
	 * The update callback settles once the router has swapped the route and
	 * Aurelia's queue is flushed; it never waits for a frame, which the
	 * browser does not produce while it captures the old view. It catches a
	 * failed route load; when the browser skips the transition, the route still
	 * changes without the fades.
	 */
	public switchTab(event: MouseEvent, tab: NavTab): boolean {
		if (
			event.button !== 0 ||
			event.altKey ||
			event.ctrlKey ||
			event.metaKey ||
			event.shiftKey
		) {
			return true
		}
		event.preventDefault()
		event.stopPropagation()
		const move = ++this.moves
		if (
			tab.id === 'timetable' &&
			!this.isDisplayed(tab) &&
			!this.timetable().isReady
		) {
			void this.holdTimetable(tab, move)
			return false
		}
		if (this.isDisplayed(tab)) {
			void this.router.load(tab.path)
			return false
		}
		this.openTapped(tab)
		return false
	}

	/**
	 * The timetable is not ready as far as is known: look again, then open it,
	 * or stay with Discovery and say how far it is.
	 */
	private async holdTimetable(tab: NavTab, move: number): Promise<void> {
		const timetable = this.timetable()
		await timetable.refresh()
		if (move !== this.moves) return
		if (timetable.isReady) {
			this.openTapped(tab)
			return
		}
		const discovery = this.tabs.find((t) => t.id === 'discovery')
		if (discovery && !this.isDisplayed(discovery)) this.open(discovery.path)
		this.ea.publish(
			new Snack(
				this.i18n.tr('discovery.progress.locked', {
					percent: Math.round(timetable.readiness * 100),
				}),
				'info',
				{ replaceKey: 'timetable-locked' },
			),
		)
	}

	/** Open the tab the fan tapped; one already highlighted does not hop. */
	private openTapped(tab: NavTab): void {
		if (!this.isHighlighted(tab)) this.justSelected = tab.id
		this.open(tab.path, () => {
			// Failed, redirected or overtaken by another navigation: the tab was
			// not selected, so reaching it later some other way must not hop.
			if (!this.isDisplayed(tab) && this.justSelected === tab.id)
				this.justSelected = ''
		})
	}

	public onHopEnd(): void {
		this.justSelected = ''
	}

	private open(path: string, settled?: () => void): void {
		this.screenTransition.switchTab(async () => {
			try {
				await this.router.load(path)
			} catch (error) {
				this.logger.error('Tab switch failed', { path, error })
			}
			settled?.()
			await tasksSettled()
		})
	}

	/**
	 * A tab is a link, which a key activates with Enter only; Material 3 tabs
	 * also take Space. Space on a focused tab follows it, through the same
	 * click as a tap.
	 */
	public pressTabWithSpace(event: KeyboardEvent): boolean {
		const tab = (event.target as Element | null)?.closest('a.nav-tab')
		if (tab && event.key === ' ' && !event.repeat) {
			// A bound handler does not cancel the key itself: Space would scroll.
			event.preventDefault()
			;(tab as HTMLElement).click()
			return false
		}
		return true
	}
}

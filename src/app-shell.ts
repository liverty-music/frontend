import {
	ICurrentRoute,
	IRouter,
	IRouterEvents,
	type Params,
	route,
} from '@aurelia/router'
import {
	type IDisposable,
	IEventAggregator,
	ILogger,
	observable,
	resolve,
	watch,
} from 'aurelia'

import type { NavTab } from './components/bottom-nav-bar/bottom-nav-tab/bottom-nav-tab'
import type { FollowLimitSheet } from './components/follow-limit-sheet/follow-limit-sheet'
import type { Artist } from './entities/artist'
import { IExpiredSignIn } from './failure/expired-sign-in'
import { type FailureCause, failureCause } from './failure/failure-cause'
import { IFailureSnack } from './failure/failure-snack'
import { createRouteModules } from './route-modules'
import {
	pathOf,
	ROOT_SCREEN,
	type RouteName,
	screenAt,
	titleKeyOf,
} from './route-specs'
import {
	addToHomeScreenAction,
	IActionMenuService,
	settingsAction,
} from './services/action-menu-service'
import { IAnimationPreference } from './services/animation-preference'
import { IAuthService } from './services/auth-service'
import { IBottomSheetTracker } from './services/bottom-sheet-tracker'
import { IBrowserHandoffService } from './services/browser-handoff-service'
import { IDockSlot } from './services/dock-slot'
import { IErrorReporter } from './services/error-reporter'
import { FollowLimitReached } from './services/follow-refusal'
import { IHomeAreaPromptService } from './services/home-area-prompt-service'
import { INotificationStore } from './services/notification-store'
import { IOnboardingService } from './services/onboarding-service'
import { IPageHeaderSlot } from './services/page-header-slot'
import { IPwaInstallService } from './services/pwa-install-service'
import { IScreenTransition } from './services/screen-transition'
import { IShellRoute } from './services/shell-route'
import { IStartUpGate } from './services/start-up-gate'
import {
	NOTIFICATION_OPENED_MESSAGE,
	NOTIFICATION_QUERY_PARAM,
} from './util/notification-link'

/**
 * Shell-owned route data. Page identity lives here and nowhere else: every
 * route names its title with `titleKey` (a `nav.*` key, the screen's one
 * English title), which the shell header shows and the browser tab title is
 * built from. `header: false` keeps the header hidden on a screen that shows
 * none. A route with a `tabIcon` is a bottom-nav tab, labelled with its title.
 * `chrome: false` hides the header, nav bar and other shell chrome (welcome,
 * sign-in callback).
 * `section` names the tab route (by `id`) a non-tab route belongs to, so the
 * bottom nav highlights that tab while it is displayed (the concert page
 * belongs to Timetable). `inAppBrowser: true` lets a route load in an app's
 * in-app browser, which every other route refuses (BrowserHandoffHook): it
 * completes something begun outside the app, or is a legal document.
 * `guestAddress` marks a screen that is a signed-in fan's only: its reads need
 * an account, so `AuthHook` sends a guest to the address it returns instead.
 */
export interface ShellRouteData {
	auth?: boolean
	chrome?: boolean
	header?: boolean
	titleKey?: string
	/** Makes the route a tab of the bottom navigation bar: svg-icon's name. */
	tabIcon?: string
	section?: string
	inAppBrowser?: boolean
	guestAddress?: (params: Params) => string
}

// Every screen's module is imported when the screen is first opened, or once
// the first screen is shown (see `createRouteModules`).
const {
	lazyRoute,
	onOpen,
	prefetch: prefetchRouteModules,
} = createRouteModules()

/**
 * The id, address and title key of a screen, from `ROUTE_SPECS`. The route
 * id is the screen's name, so the bottom nav's `data-nav` and a `section`
 * name the screen as its spec does.
 */
function screen(name: RouteName): {
	id: string
	path: string
} {
	return { id: name, path: pathOf(name) }
}

/** The public page of the concert in the address, which invites a sign-up. */
const concertPage = (params: Params): string => `concerts/${params.id}`

// Route table. The tabs come first, so their modules are the first ones fetched
// ahead. The bottom nav shows them in their order here (Timetable, Discovery,
// My Artists, Tickets), two on each side of the action menu's centre slot.
export const routes = [
	{
		// The open concert sheet is the `concert` query parameter of this
		// address, like the filters, so the route has one path.
		...screen('timetable'),
		component: lazyRoute(() => import('./routes/timetable/timetable-route')),
		data: {
			needsHomeArea: true,
			titleKey: titleKeyOf('timetable'),
			tabIcon: 'home',
		},
	},
	{
		...screen('discovery'),
		component: lazyRoute(() => import('./routes/discovery/discovery-route')),
		data: {
			auth: false,
			titleKey: titleKeyOf('discovery'),
			tabIcon: 'discovery',
		},
	},
	{
		...screen('my-artists'),
		component: lazyRoute(() => import('./routes/my-artists/my-artists-route')),
		data: {
			titleKey: titleKeyOf('my-artists'),
			tabIcon: 'my-artists',
		},
	},
	{
		// Account-bound tickets issued from captured lottery wins and purchases.
		...screen('tickets'),
		component: lazyRoute(() => import('./routes/tickets/tickets-route')),
		data: {
			titleKey: titleKeyOf('tickets'),
			tabIcon: 'ticket',
		},
	},
	{
		path: '',
		redirectTo: pathOf(ROOT_SCREEN),
	},
	{
		...screen('welcome'),
		component: lazyRoute(() => import('./routes/welcome/welcome-route')),
		data: { auth: false, chrome: false, titleKey: titleKeyOf('welcome') },
	},
	{
		...screen('sign-in-callback'),
		component: lazyRoute(
			() => import('./routes/sign-in-callback/sign-in-callback-route'),
		),
		data: {
			auth: false,
			chrome: false,
			inAppBrowser: true,
			titleKey: titleKeyOf('sign-in-callback'),
		},
	},
	{
		// Return leg of the fresh sign-in of passkey management and the
		// withdrawal screen (a second OIDC client with a short-lived, in-memory
		// token; OpenSpec changes `fan-passkey-recovery-and-management` D3 and
		// `delete-fan-accounts` D4).
		...screen('passkeys-callback'),
		component: lazyRoute(
			() => import('./routes/passkeys-callback/passkeys-callback-route'),
		),
		data: {
			auth: false,
			chrome: false,
			inAppBrowser: true,
			titleKey: titleKeyOf('passkeys-callback'),
		},
	},
	{
		// The "can't sign in" screen: guests and signed-in fans ask for an email
		// link that registers a new passkey.
		...screen('sign-in-help'),
		component: lazyRoute(
			() => import('./routes/sign-in-help/sign-in-help-route'),
		),
		data: { auth: false, titleKey: titleKeyOf('sign-in-help') },
	},
	{
		// Marking concerts by tearing their tickets, opened by Timetable's share
		// action. It takes the whole screen and has its own back button.
		...screen('timetable-pick'),
		component: lazyRoute(
			() => import('./routes/timetable-pick/timetable-pick-route'),
		),
		data: {
			chrome: false,
			needsHomeArea: true,
			titleKey: titleKeyOf('timetable-pick'),
			section: 'timetable',
		},
	},
	{
		// The public, shareable page of one first-party Concert. Guests open it
		// from shared links, so it does not wait for auth readiness. It belongs
		// to Timetable: the timetable's first-party cards open it.
		...screen('concert'),
		component: lazyRoute(() => import('./routes/concert/concert-route')),
		data: {
			auth: false,
			header: false,
			titleKey: titleKeyOf('concert'),
			section: 'timetable',
		},
	},
	{
		// The checkout of one TicketStock (seat type, `?stock=`) of a Concert,
		// in its first-come sale. Signed-in fans only; a guest is sent through
		// sign-up from the concert page.
		...screen('checkout'),
		component: lazyRoute(() => import('./routes/checkout/checkout-route')),
		data: {
			guestAddress: concertPage,
			titleKey: titleKeyOf('checkout'),
			section: 'timetable',
		},
	},
	{
		// Public, directly-linkable privacy/analytics screen. Consent
		// application logic lives in ConsentService.
		...screen('consent'),
		component: lazyRoute(() => import('./routes/consent/consent-route')),
		data: { auth: false, header: false, titleKey: titleKeyOf('consent') },
	},
	// PocketSign Stamp callback (identity-ekyc-jpki, Stamp redirect flow).
	// The PocketSign app returns here after the fan reads their card. Auth is
	// required: the fan must be authenticated when they return from the app.
	// No `auth: false` — the AuthHook guards this route.
	{
		...screen('identity-verification-callback'),
		component: lazyRoute(
			() =>
				import('./routes/identity-verification-callback/identity-verification-callback-route'),
		),
		data: {
			guestAddress: () => 'timetable',
			header: false,
			inAppBrowser: true,
			titleKey: titleKeyOf('identity-verification-callback'),
		},
	},
	// The lottery entry of one TicketStock (seat type, `?stock=`) of a Concert
	// in a lottery sale (`?sale=`), opened from the concert page's ticket
	// section. Signed-in fans only; a guest is sent through sign-up from the
	// concert page.
	{
		...screen('new-lottery-entry'),
		component: lazyRoute(
			() => import('./routes/new-lottery-entry/new-lottery-entry-route'),
		),
		data: {
			guestAddress: concertPage,
			titleKey: titleKeyOf('new-lottery-entry'),
			section: 'timetable',
		},
	},
	// The fan's entries in that sale (`?sale=`) and their states. Reached
	// from the entry screen once the entry is made.
	{
		...screen('lottery-entries'),
		component: lazyRoute(
			() => import('./routes/lottery-entries/lottery-entries-route'),
		),
		data: {
			guestAddress: concertPage,
			titleKey: titleKeyOf('lottery-entries'),
			section: 'timetable',
		},
	},
	// The application for official resale tickets of one sold-out TicketStock
	// (seat type, `?stock=`) of a Concert, opened from the concert page's
	// ticket section. Signed-in fans only; a guest is sent through sign-up from
	// the concert page.
	{
		...screen('new-resale-entry'),
		component: lazyRoute(
			() => import('./routes/new-resale-entry/new-resale-entry-route'),
		),
		data: {
			guestAddress: concertPage,
			titleKey: titleKeyOf('new-resale-entry'),
			section: 'timetable',
		},
	},
	// The fan's resale entries and their states; the resale emails link here.
	{
		...screen('resale-entries'),
		component: lazyRoute(
			() => import('./routes/resale-entries/resale-entries-route'),
		),
		data: {
			guestAddress: () => 'tickets',
			titleKey: titleKeyOf('resale-entries'),
			section: 'timetable',
		},
	},
	// The notification center opens from the bell in the header; not a tab.
	{
		...screen('notifications'),
		component: lazyRoute(
			() => import('./routes/notifications/notifications-route'),
		),
		data: { titleKey: titleKeyOf('notifications') },
	},
	// Settings is not a tab: it opens from the last item of the action menu on
	// the four tab pages (`isTabRoute`), and highlights no tab.
	{
		...screen('settings'),
		component: lazyRoute(() => import('./routes/settings/settings-route')),
		data: { titleKey: titleKeyOf('settings') },
	},
	// Passkey management, opened from the Settings Passkeys row. Signed-in
	// fans only; its canLoad requires the passkey-management token.
	{
		...screen('passkeys'),
		component: lazyRoute(() => import('./routes/passkeys/passkeys-route')),
		data: { titleKey: titleKeyOf('passkeys') },
	},
	// The withdrawal screen, opened from the Settings Delete account control.
	// Signed-in fans only; it asks for the same fresh sign-in as passkey
	// management before it deletes (OpenSpec change `delete-fan-accounts`).
	{
		...screen('delete-account'),
		component: lazyRoute(
			() => import('./routes/delete-account/delete-account-route'),
		),
		data: { titleKey: titleKeyOf('delete-account') },
	},
	// The Plan screen, opened from the Settings Plan row and the My Artists
	// remaining-follows card. A guest roams here like elsewhere and is shown
	// the sign-in invitation (OpenSpec change `cap-follows-with-fan-plans`).
	{
		...screen('plan'),
		component: lazyRoute(() => import('./routes/plan/plan-route')),
		data: { titleKey: titleKeyOf('plan') },
	},
	// Order detail. Authenticated by default — the order must belong to the
	// caller (non-revealing NotFound otherwise). Reached by link from Tickets;
	// NOT wired into the bottom nav.
	{
		...screen('order'),
		component: lazyRoute(() => import('./routes/order/order-route')),
		data: {
			guestAddress: () => 'tickets',
			titleKey: titleKeyOf('order'),
		},
	},
	// Legal documents. Public (`auth: false`) so guests can open them
	// without an account, and so each has a stable, directly-linkable URL
	// (the product ships as a PWA only — there is no app-store listing).
	// Linked from Settings via the root router (SettingsRoute.openLegal),
	// not a `load`/`href` attribute: the attribute would resolve relative to
	// the Settings routing context (`/settings/legal/terms` → AUR3174).
	{
		...screen('legal/terms'),
		component: lazyRoute(() => import('./routes/legal/terms-route')),
		data: {
			auth: false,
			header: false,
			inAppBrowser: true,
			titleKey: titleKeyOf('legal/terms'),
		},
	},
	{
		...screen('legal/privacy'),
		component: lazyRoute(() => import('./routes/legal/privacy-route')),
		data: {
			auth: false,
			header: false,
			inAppBrowser: true,
			titleKey: titleKeyOf('legal/privacy'),
		},
	},
	{
		...screen('legal/licenses'),
		component: lazyRoute(() => import('./routes/legal/licenses-route')),
		data: {
			auth: false,
			header: false,
			inAppBrowser: true,
			titleKey: titleKeyOf('legal/licenses'),
		},
	},
	// The 特商法 表記 of the follow plans, linked from Settings and the plan
	// list.
	{
		...screen('legal/commercial-transactions'),
		component: lazyRoute(
			() => import('./routes/legal/commercial-transactions-route'),
		),
		data: {
			auth: false,
			header: false,
			inAppBrowser: true,
			titleKey: titleKeyOf('legal/commercial-transactions'),
		},
	},
]

/** Whether a screen shows the header and the navigation bar (`data.chrome`). */
function chromeOf(name: RouteName | undefined): boolean {
	const table: readonly {
		path: string
		id?: string
		data?: ShellRouteData
	}[] = routes
	return table.find((route) => route.id === name)?.data?.chrome !== false
}

/** The bottom navigation bar's tabs: the routes with a `tabIcon`. */
export const tabs: readonly NavTab[] = routes.flatMap((route) => {
	if (!('data' in route)) return []
	const { tabIcon, titleKey }: ShellRouteData = route.data
	return tabIcon && titleKey
		? [{ id: route.id, path: route.path, icon: tabIcon, labelKey: titleKey }]
		: []
})

const loadNotFound = () => import('./routes/not-found/not-found-route')

/**
 * The addresses below a screen that are no screen (`/tickets/x`). The router
 * takes the screen's own path for a match and looks for the rest inside that
 * screen, which has no screens of its own; the fallback below never sees it.
 */
const belowScreens = {
	id: 'below-screens',
	path: routes.flatMap(({ path }) => (path === '' ? [] : [`${path}/*rest`])),
	component: lazyRoute(loadNotFound),
	// The router takes the data of a lazy route from here, not from the screen.
	data: { auth: false, header: false, titleKey: 'nav.notFound' },
}

@route({
	title: 'Liverty Music',
	routes: [...routes, belowScreens],
	fallback: onOpen(loadNotFound),
})
export class AppShell {
	protected readonly tabs = tabs
	private readonly router = resolve(IRouter)
	private readonly routerEvents = resolve(IRouterEvents)
	private readonly screenTransition = resolve(IScreenTransition)
	public readonly auth = resolve(IAuthService)
	public readonly onboarding = resolve(IOnboardingService)
	public readonly notifications = resolve(INotificationStore)
	/** The header's trailing place a route may fill (see the template). */
	public readonly headerSlot = resolve(IPageHeaderSlot)
	public readonly dockSlot = resolve(IDockSlot)
	// Global FAB action launcher registry. The shell owns the single launcher
	// instance and gates its visibility on `showNav && actions.length`.
	public readonly actionMenu = resolve(IActionMenuService)
	/** Resolved here so the root carries the Animation setting from the start. */
	protected readonly animation = resolve(IAnimationPreference)
	// The launcher's last item on the tab pages: the only way into Settings.
	private readonly settingsItem = settingsAction(() => {
		void this.router.load('settings')
	})
	// Offered before Settings on the tab pages while the fan may install.
	private readonly installItem = addToHomeScreenAction(() => {
		void this.pwaInstall.startInstall('action_menu')
	})
	// Open bottom sheets, app-wide: the FAB steps aside while any is open.
	public readonly sheets = resolve(IBottomSheetTracker)
	private readonly errorReporter = resolve(IErrorReporter)
	// The router's record of the displayed route, updated on navigation-end.
	private readonly currentRoute = resolve(ICurrentRoute)
	private readonly logger = resolve(ILogger).scopeTo('AppShell')
	private readonly ea = resolve(IEventAggregator)
	private readonly failureSnack = resolve(IFailureSnack)
	private readonly expiredSignIn = resolve(IExpiredSignIn)

	// Constructed here so its `beforeinstallprompt` listener is registered
	// before any routing begins. AppShell activates ahead of the first
	// navigation, so this captures the event Chrome fires during the
	// `/auth/callback` page load — otherwise the prompt is silently lost.
	private readonly pwaInstall = resolve(IPwaInstallService)

	private readonly subscriptions: IDisposable[] = []

	private readonly homeAreaPrompt = resolve(IHomeAreaPromptService)

	/**
	 * The home-area prompt's component, fetched when a screen first asks for
	 * the home: most visits never see it, so it is not part of the start-up
	 * download. Set only once loaded: `au-compose` cannot recover from a
	 * component that rejects.
	 */
	@observable public homeAreaPromptView: unknown = null
	private isPromptLoading = false

	@watch((vm: AppShell) => vm.homeAreaPrompt.isWanted)
	protected onHomeAreaWanted(wanted: boolean): void {
		if (!wanted || this.homeAreaPromptView || this.isPromptLoading) return
		const askedFor = this.homeAreaPrompt.visit
		this.isPromptLoading = true
		void import('./components/home-area-prompt/home-area-prompt').then(
			(m) => {
				this.isPromptLoading = false
				this.homeAreaPromptView = m.HomeAreaPrompt
			},
			// A chunk that cannot be fetched (offline, or replaced by a deploy)
			// would leave the screen waiting for a prompt that never opens: say
			// so, and let the screen go on without asking.
			(err: unknown) => {
				this.isPromptLoading = false
				this.logger.error('The home-area prompt could not be loaded', {
					error: err,
				})
				// Another screen has been shown meanwhile: it gets its own
				// attempt, and only the screen that asked goes on without.
				if (this.homeAreaPrompt.visit !== askedFor) {
					this.onHomeAreaWanted(this.homeAreaPrompt.isWanted)
					return
				}
				this.homeAreaPrompt.navigated(false)
			},
		)
	}

	/**
	 * The follow-limit sheet's component: not part of the start-up download,
	 * fetched once the first screen is up so it is in the view before a follow
	 * is refused. Once there the sheet hears the refusals itself.
	 */
	@observable public followLimitSheetView: unknown = null
	/** The artist of a refusal that came before the sheet did. */
	private refusedArtist: Artist | null = null

	public set followLimitSheetComposition(
		composition: { controller: { viewModel: unknown } } | undefined,
	) {
		const artist = this.refusedArtist
		if (!composition || !artist) return
		this.refusedArtist = null
		void (composition.controller.viewModel as FollowLimitSheet).show(artist)
	}

	private onFollowLimitReached(artist: Artist): void {
		if (this.followLimitSheetView) return
		this.refusedArtist = artist
		void this.loadFollowLimitSheet()
	}

	private async loadFollowLimitSheet(): Promise<void> {
		try {
			const m =
				await import('./components/follow-limit-sheet/follow-limit-sheet')
			this.followLimitSheetView = m.FollowLimitSheet
		} catch (err) {
			// Offline, or the chunk replaced by a deploy: the next refusal tries
			// again, and says so when the fan is waiting for the sheet.
			this.logger.error('The follow-limit sheet could not be loaded', {
				error: err,
			})
			if (!this.refusedArtist) return
			this.refusedArtist = null
			this.failureSnack.show('followLimit.loadFailed', err)
		}
	}

	// The route the chrome follows: set while the next route loads, after its
	// guards pass and before its page attaches (ShellRouteHook).
	private readonly shellRoute = resolve(IShellRoute)
	private readonly startUp = resolve(IStartUpGate)
	private readonly handoff = resolve(IBrowserHandoffService)

	/** The displayed route's data, updated at navigation-end. */
	private get displayedData(): ShellRouteData | undefined {
		return this.currentRoute.parameterInformation[0]?.config?.data as
			ShellRouteData | undefined
	}

	/**
	 * i18n key of the displayed route's header title (`data.titleKey`). It
	 * changes at navigation-end, with the bottom-nav highlight, not while the
	 * next route loads: a route slower than ScreenTransition's patience (1 s)
	 * leaves the old page in view, and a title changed earlier would name a
	 * screen that is not shown. Empty while a header appears ahead of its
	 * route (welcome → Discovery), and on a route that shows no header.
	 */
	public get titleKey(): string {
		const data = this.displayedData
		if (data?.chrome === false || data?.header === false) return ''
		return data?.titleKey ?? ''
	}

	/**
	 * Whether the page header shows. Follows the route being loaded, like
	 * `showNav`, so the page attaches under the header it will have; a route
	 * with `header: false` or no title (consent, the concert page, legal, the
	 * not-found fallback) renders none.
	 */
	public get showHeader(): boolean {
		const data = this.shellRoute.data
		if (!this.showNav || data?.header === false) return false
		return Boolean(data?.titleKey)
	}

	/**
	 * Whether the header and the navigation bar show (`data.chrome`). Changes
	 * while the next route loads, before the page attaches: a page that
	 * measures itself when it attaches (Discovery's bubble field) is laid out
	 * once, at its final size. Until the first route loads it follows the address
	 * the app is opened at (`binding`). False under the entrance screen of an
	 * in-app browser.
	 */
	public get showNav(): boolean {
		return !this.handoff.gate && this.shellRoute.data?.chrome !== false
	}

	/**
	 * Whether the displayed route is one of the bottom-nav tabs.
	 * The FAB launcher ends with the Settings item only there.
	 */
	public get isTabRoute(): boolean {
		return this.displayedData?.tabIcon !== undefined
	}

	@watch((vm: AppShell) => vm.isTabRoute)
	protected isTabRouteChanged(): void {
		this.applySettingsItem()
	}

	@watch((vm: AppShell) => vm.pwaInstall.isOfferedInstalling)
	protected isOfferedInstallingChanged(): void {
		this.applySettingsItem()
	}

	private applySettingsItem(): void {
		if (!this.isTabRoute) {
			this.actionMenu.setTrailing(null)
			return
		}
		this.actionMenu.setTrailing(
			this.pwaInstall.isOfferedInstalling
				? [this.installItem, this.settingsItem]
				: this.settingsItem,
		)
	}

	/**
	 * Why the first screen could not be opened: no earlier screen is there to
	 * stay on, so its place shows the page error.
	 */
	@observable public openFailure: FailureCause | null = null

	/** Opens the address again; the page error is busy until the page goes. */
	public reload(): Promise<never> {
		window.location.reload()
		return new Promise(() => undefined)
	}

	/** Whether a screen has been on display since the start. */
	private screenShown = false

	/** The bell in the header opens the notification center. */
	public openNotifications(): void {
		void this.router.load('notifications')
	}

	// Refreshes the bell when a sign-in completes after the app started.
	@watch((vm: AppShell) => vm.auth.isAuthenticated)
	protected isAuthenticatedChanged(): void {
		void this.notifications.refresh()
	}

	private readonly onVisibilityChange = (): void => {
		if (document.visibilityState === 'visible') {
			void this.notifications.refresh()
		}
	}

	/**
	 * Marks the notification read whose push the fan opened: the Service Worker
	 * names it in the URL, because it holds no access token. A guest's stays
	 * unread. The parameter is removed either way, so it never lingers in a URL
	 * the fan shares or reloads.
	 */
	private async markOpenedNotification(): Promise<void> {
		const url = new URL(window.location.href)
		const id = url.searchParams.get(NOTIFICATION_QUERY_PARAM)
		if (!id) return
		url.searchParams.delete(NOTIFICATION_QUERY_PARAM)
		window.history.replaceState(window.history.state, '', url)
		await this.markReadIfSignedIn(id)
	}

	/**
	 * Marks the notification read whose push the fan opened while this window
	 * was already on its page: the Service Worker brings the window to the front
	 * and names the notification in a message instead of the URL.
	 */
	private readonly onServiceWorkerMessage = (event: MessageEvent): void => {
		const data = event.data as
			{ type?: string; notificationId?: string } | undefined
		if (data?.type === NOTIFICATION_OPENED_MESSAGE && data.notificationId) {
			void this.markReadIfSignedIn(data.notificationId)
		}
	}

	/** A guest's notification stays unread. */
	private async markReadIfSignedIn(id: string): Promise<void> {
		await this.auth.ready
		if (this.auth.isAuthenticated) {
			await this.notifications.markRead(id)
		}
	}

	/**
	 * Whether the screen of the opened address shows the chrome. One without it
	 * opens without it: the navigation bar would show until the screen's files
	 * are there, and then vanish. Welcome sends a signed-in fan on to the
	 * Timetable, so for them the bar is right.
	 */
	private opensWithChrome(): boolean {
		const opened = screenAt(window.location.pathname)
		if (opened === 'welcome' && this.auth.storedSub() !== null) return true
		return chromeOf(opened)
	}

	public binding(): void {
		this.shellRoute.data ??= { chrome: this.opensWithChrome() }
		this.applySettingsItem()
		void this.auth.ready.then(() => this.notifications.refresh())
		void this.expiredSignIn.watch()
		document.addEventListener('visibilitychange', this.onVisibilityChange)
		navigator.serviceWorker?.addEventListener(
			'message',
			this.onServiceWorkerMessage,
		)
		this.subscriptions.push(this.screenTransition.watch())
		this.subscriptions.push(
			this.ea.subscribe(FollowLimitReached, (message) => {
				this.onFollowLimitReached(message.artist)
			}),
		)
		this.subscriptions.push(
			this.routerEvents.subscribe('au:router:navigation-error', (event) => {
				this.logger.error('Navigation error', { event })
				this.restoreShellRoute()
				const err = event.error ?? new Error('Navigation failed')
				this.errorReporter.captureError(err, 'router_navigation_error')
				if (this.screenShown) {
					this.failureSnack.show('failure.openScreen', err)
				} else {
					this.openFailure = failureCause(err)
				}
			}),
		)

		this.subscriptions.push(
			this.routerEvents.subscribe('au:router:navigation-cancel', () => {
				this.restoreShellRoute()
			}),
		)

		this.subscriptions.push(
			this.routerEvents.subscribe('au:router:navigation-end', () => {
				this.openFailure = null
				if (!this.screenShown) {
					// The first route is on screen: import the others when idle.
					this.screenShown = true
					// The first screen's start-up comes first: its entrance has a
					// frame budget the imports below would break (StartUpGate).
					const ready = () => this.startUp.whenOpen()
					void ready().then(() => prefetchRouteModules(ready))
					// Not held: Discovery itself can refuse a follow at the limit, and the
					// sheet is one small chunk (7 KB; the screens held are 25 to 120 KB).
					void this.loadFollowLimitSheet()
				}
				const node = this.router.routeTree.root.children[0]
				const name = node?.path ?? 'unknown'
				this.errorReporter.addBreadcrumb('navigation', name)
				void this.markOpenedNotification()
			}),
		)
	}

	/**
	 * Back to the displayed route's data after a navigation that loaded and
	 * then failed, so the chrome matches the page still on screen.
	 */
	private restoreShellRoute(): void {
		this.shellRoute.data = this.displayedData ?? null
	}

	public unbinding(): void {
		for (const sub of this.subscriptions) {
			sub.dispose()
		}
		this.subscriptions.length = 0
		document.removeEventListener('visibilitychange', this.onVisibilityChange)
		navigator.serviceWorker?.removeEventListener(
			'message',
			this.onServiceWorkerMessage,
		)
		this.actionMenu.setTrailing(null)
	}
}

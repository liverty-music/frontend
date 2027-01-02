import { I18N, I18nConfiguration } from '@aurelia/i18n'
import { IRouter, RouterConfiguration } from '@aurelia/router'
import { tasksSettled } from '@aurelia/runtime'
import { createFixture } from '@aurelia/testing'
import { AppTask, CustomElement, IEventAggregator, Registration } from 'aurelia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { Snack } from '../shared/ui/snack-bar/snack'
import { AppShell } from '../src/app-shell'
import { BottomNavBar } from '../src/components/bottom-nav-bar/bottom-nav-bar'
import { NotificationBell } from '../src/components/notification-bell/notification-bell'
import { PageHeader } from '../src/components/page-header/page-header'
import { SvgIcon } from '../src/components/svg-icon/svg-icon'
import { IAppConfig } from '../src/config/app-config'
import type { Artist } from '../src/entities/artist'
import { IFailureSnack } from '../src/failure/failure-snack'
import { ShellRouteHook } from '../src/hooks/shell-route-hook'
import { IAnalyticsService } from '../src/lib/analytics/analytics-service'
import ja from '../src/locales/ja/translation.json'
import { documentTitle } from '../src/route-title'
import { IActionMenuService } from '../src/services/action-menu-service'
import { IAuthService } from '../src/services/auth-service'
import { IBottomSheetTracker } from '../src/services/bottom-sheet-tracker'
import { IConcertStore } from '../src/services/concert-store'
import { IErrorReporter } from '../src/services/error-reporter'
import { IFollowPlanStore } from '../src/services/follow-plan-store'
import { FollowLimitReached } from '../src/services/follow-refusal'
import { IFollowStore } from '../src/services/follow-store'
import { INotificationManager } from '../src/services/notification-manager'
import { INotificationStore } from '../src/services/notification-store'
import { IOnboardingService } from '../src/services/onboarding-service'
import { IPushService } from '../src/services/push-service'
import { IPwaInstallService } from '../src/services/pwa-install-service'
import { IShellRoute } from '../src/services/shell-route'
import { IStartUpGate } from '../src/services/start-up-gate'
import { IUserStore } from '../src/services/user-store'
import { createMockAppConfig } from './helpers/mock-app-config'
import {
	createMockFollowPlanStore,
	createMockFollowStore,
} from './helpers/mock-rpc-clients'
import { myArtistsGuard, routeAttached } from './helpers/route-stubs'

// Route modules are replaced by one-element stubs so the real router can load
// and display them without each route's full component tree.
const { stub } = vi.hoisted(() => ({
	stub: (name: string) => () =>
		import('./helpers/route-stubs').then((m) => m.routeModule(name)),
}))
vi.mock('../src/routes/welcome/welcome-route', stub('WelcomeRoute'))
vi.mock(
	'../src/routes/sign-in-callback/sign-in-callback-route',
	stub('SignInCallbackRoute'),
)
vi.mock('../src/routes/timetable/timetable-route', stub('TimetableRoute'))
vi.mock('../src/routes/concert/concert-route', stub('ConcertRoute'))
vi.mock('../src/routes/discovery/discovery-route', stub('DiscoveryRoute'))
vi.mock('../src/routes/my-artists/my-artists-route', stub('MyArtistsRoute'))
vi.mock('../src/routes/settings/settings-route', stub('SettingsRoute'))
vi.mock('../src/routes/consent/consent-route', stub('ConsentRoute'))
vi.mock(
	'../src/routes/identity-verification-callback/identity-verification-callback-route',
	stub('IdentityVerificationCallbackRoute'),
)
vi.mock(
	'../src/routes/new-lottery-entry/new-lottery-entry-route',
	stub('NewLotteryEntryRoute'),
)
vi.mock(
	'../src/routes/lottery-entries/lottery-entries-route',
	stub('LotteryEntriesRoute'),
)
vi.mock('../src/routes/legal/terms-route', stub('TermsRoute'))
vi.mock('../src/routes/legal/privacy-route', stub('PrivacyRoute'))
vi.mock('../src/routes/legal/licenses-route', stub('LicensesRoute'))
vi.mock('../src/routes/tickets/tickets-route', stub('TicketsRoute'))
vi.mock('../src/routes/order/order-route', stub('OrderRoute'))
// The not-found fallback is rendered for real: its own route config carries
// its title.
vi.mock(
	'../src/routes/sign-in-help/sign-in-help-route',
	stub('SignInHelpRoute'),
)
vi.mock(
	'../src/routes/passkeys-callback/passkeys-callback-route',
	stub('PasskeysCallbackRoute'),
)
vi.mock('../src/routes/passkeys/passkeys-route', stub('PasskeysRoute'))
vi.mock(
	'../src/routes/notifications/notifications-route',
	stub('NotificationsRoute'),
)
vi.mock(
	'../src/routes/delete-account/delete-account-route',
	stub('DeleteAccountRoute'),
)
vi.mock('../src/routes/checkout/checkout-route', stub('CheckoutRoute'))
vi.mock(
	'../src/routes/new-resale-entry/new-resale-entry-route',
	stub('NewResaleEntryRoute'),
)
vi.mock(
	'../src/routes/resale-entries/resale-entries-route',
	stub('ResaleEntriesRoute'),
)

const PAGE_HEADER = 'page-header'
const BOTTOM_NAV = 'bottom-nav-bar'

/**
 * Renders the real AppShell (template, route table and fallback) under the
 * real router. These are the assertions an Aurelia upgrade would most
 * plausibly break — template compilation, `if.bind` evaluation, viewport
 * registration and the router's record of the current route — and Aurelia automerge is
 * gated on them (OpenSpec change `automate-dependency-updates`, design D17).
 * Do not re-skip.
 */
describe('app-shell', () => {
	let fixture: Awaited<ReturnType<typeof renderShell>>
	let router: IRouter
	let captureError: ReturnType<typeof vi.fn>
	let showFailure: ReturnType<typeof vi.fn>

	interface ShellState {
		isAuthenticated?: boolean
		/** The device keeps a session, which may still have to be renewed. */
		keepsSession?: boolean
		onboarding?: { isOnboarding: boolean; isCompleted: boolean }
		unreadCount?: number
		/** Render with the app's Japanese catalog instead of bare keys. */
		japanese?: boolean
		/** Use the app's own PwaInstallService in place of the stub. */
		realPwaInstall?: boolean
		/** Called when the router starts a navigation, the first one included. */
		onNavigationStart?: () => void
		/** Hold the start-up gate from before the first navigation, as Discovery does. */
		holdStartUp?: (release: () => void) => void
	}

	let notificationStore: {
		unreadCount: number
		refresh: ReturnType<typeof vi.fn>
		markRead: ReturnType<typeof vi.fn>
	}

	async function renderShell(state: ShellState = {}) {
		captureError = vi.fn()
		showFailure = vi.fn()
		notificationStore = {
			unreadCount: state.unreadCount ?? 0,
			refresh: vi.fn(async () => {}),
			markRead: vi.fn(async () => {}),
		}
		const shell: ReturnType<typeof createFixture> | undefined = createFixture(
			CustomElement.getDefinition(AppShell).template as string,
			AppShell,
			[
				// The tab title is built as in main.ts.
				RouterConfiguration.customize({
					buildTitle: (transition) =>
						documentTitle(
							transition,
							(key) => shell?.container.get(I18N).tr(key) ?? key,
						),
				}),
				// Child CEs in the shell template (page-error, snack-bar, …)
				// resolve I18N at construction, so the real plugin is registered;
				// with no resources `t` renders the key itself.
				I18nConfiguration.customize((options) => {
					options.initOptions = state.japanese
						? {
								lng: 'ja',
								resources: { ja: { translation: ja } },
								fallbackLng: 'ja',
								interpolation: { escapeValue: false },
							}
						: {
								lng: 'en',
								resources: { en: { translation: {} } },
								fallbackLng: 'en',
								interpolation: { escapeValue: false },
							}
				}),
				// As in main.ts: the shell's chrome follows the route as it loads.
				ShellRouteHook,
				BottomNavBar,
				PageHeader,
				NotificationBell,
				SvgIcon,
				Registration.instance(INotificationStore, notificationStore),
				Registration.instance(IFailureSnack, { show: showFailure }),
				Registration.instance(IErrorReporter, {
					captureError,
					addBreadcrumb: vi.fn(),
				}),
				Registration.instance(IAuthService, {
					isAuthenticated: state.isAuthenticated ?? false,
					storedSub: () => (state.keepsSession ? 'fan-1' : null),
					ready: Promise.resolve(),
				}),
				Registration.instance(IOnboardingService, {
					isOnboarding: false,
					isCompleted: false,
					...state.onboarding,
					currentStep: 'lp',
					spotlightActive: false,
					spotlightTarget: '',
					spotlightMessage: '',
					spotlightRadius: '12px',
				}),
				// AppShell eagerly resolves IPwaInstallService; a stub keeps DI from
				// constructing the real one, which reads `window.matchMedia`. The
				// app is not installed, so the banner shows wherever it is mounted.
				// A signed-in, onboarded fan also mounts the notification prompt;
				// its push dependencies are stubbed (permission granted, so it
				// stays hidden).
				Registration.instance(IPushService, {}),
				// The shell hosts the home-area prompt, closed for a fan with a home.
				Registration.instance(IUserStore, {
					needsHome: false,
					currentHome: 'JP-13',
				}),
				// The shell hosts the follow-limit sheet.
				Registration.instance(IFollowStore, createMockFollowStore()),
				// The nav bar reads how ready the timetable is, from no follows.
				Registration.instance(IConcertStore, {
					artistsWithConcertsCount: 0,
					artistsWithConcerts: new Set<string>(),
				}),
				Registration.instance(IAppConfig, createMockAppConfig()),
				Registration.instance(IFollowPlanStore, createMockFollowPlanStore()),
				Registration.instance(IAnalyticsService, { capture: vi.fn() }),
				Registration.instance(INotificationManager, { permission: 'granted' }),
				...(state.realPwaInstall
					? []
					: [
							Registration.instance(IPwaInstallService, {
								canShowFab: false,
								isIos: false,
								isOfferedInstalling: true,
								startInstall: vi.fn(async () => {}),
							}),
						]),
				AppTask.creating(IEventAggregator, (ea) => {
					ea.subscribe('au:router:navigation-start', () =>
						state.onNavigationStart?.(),
					)
				}),
				AppTask.creating(IStartUpGate, (gate) => {
					state.holdStartUp?.(gate.hold(60_000))
				}),
			],
		)
		await shell.started
		return shell
	}

	async function go(path: string): Promise<void> {
		await router.load(path).catch(() => undefined)
		await tasksSettled()
	}

	const host = () => fixture.appHost
	/** The tag of the route element in the viewport (a stub, or not-found). */
	const displayedRoute = () =>
		host().querySelector('au-viewport > *')?.localName
	const headerTitle = () =>
		host().querySelector(`${PAGE_HEADER} h1`)?.textContent ?? null
	const activeTabs = () =>
		[...host().querySelectorAll(`${BOTTOM_NAV} [data-active="true"]`)].map(
			(a) => a.getAttribute('data-nav'),
		)

	/** Whether `action` changes anything in the page header or the nav bar. */
	async function identityWritesDuring(action: () => Promise<void>) {
		const writes: MutationRecord[] = []
		const observer = new MutationObserver((records) => writes.push(...records))
		observer.observe(host(), {
			subtree: true,
			childList: true,
			characterData: true,
			attributes: true,
			attributeFilter: ['data-active'],
		})
		await action()
		writes.push(...observer.takeRecords())
		observer.disconnect()
		const isIdentity = (n: Node | null): boolean =>
			n instanceof Element && n.closest(`${PAGE_HEADER}, ${BOTTOM_NAV}`) != null
		return writes.some(
			(r) =>
				r.type === 'attributes' ||
				isIdentity(r.target) ||
				isIdentity(r.target.parentElement) ||
				[...r.addedNodes, ...r.removedNodes].some(isIdentity),
		)
	}

	beforeEach(async () => {
		window.history.replaceState(null, '', '/')
		myArtistsGuard.allow = true
		myArtistsGuard.fail = false
		myArtistsGuard.loadFail = false
		myArtistsGuard.loadMs = 0
		myArtistsGuard.onLoading = null
		routeAttached.probe = null
		fixture = await renderShell()
		router = fixture.container.get(IRouter)
	})

	afterEach(async () => {
		await fixture.stop(true)
	})

	describe('shell rendering', () => {
		it('renders the routing viewport', () => {
			expect(host().querySelector('au-viewport')).not.toBeNull()
		})

		it('renders the navigation bar when the route shows chrome', async () => {
			await go('discovery')
			expect(host().querySelector(BOTTOM_NAV)).not.toBeNull()
		})

		// @spec components/infrastructure/fan/web/global/bottom-nav-bar "Non-fullscreen route"
		it.each(['timetable', 'consent'])(
			'shows the navigation on %s',
			async (path) => {
				await go('welcome')
				await go(path)
				expect(host().querySelector(BOTTOM_NAV)).not.toBeNull()
			},
		)
	})

	describe('chrome', () => {
		// @spec components/infrastructure/fan/web/global/bottom-nav-bar "Navigation hidden on fullscreen screens"
		// @spec components/infrastructure/fan/web/global/bottom-nav-bar "Fullscreen route"
		it.each([
			'welcome',
			'auth/callback',
			'auth/passkeys-callback',
			'timetable/pick',
		])(
			'hides the header and nav bar on %s (data.chrome: false)',
			async (path) => {
				await go('discovery')
				await go(path)
				expect(host().querySelector(BOTTOM_NAV)).toBeNull()
				expect(host().querySelector(PAGE_HEADER)).toBeNull()
			},
		)

		/** Opens the app at `address`; tells whether the nav bar was ever there. */
		async function navBarWhileOpening(
			address: string,
			state: ShellState = {},
		): Promise<boolean> {
			await fixture.stop(true)
			window.history.replaceState(null, '', address)
			let seen = false
			fixture = await renderShell({
				...state,
				onNavigationStart: () => {
					seen ||= document.querySelector(BOTTOM_NAV) != null
				},
			})
			router = fixture.container.get(IRouter)
			return seen
		}

		// @spec components/infrastructure/fan/web/global/bottom-nav-bar "The app is opened on a fullscreen screen"
		it.each([
			'/',
			'/welcome',
			'/auth/callback?code=1',
			'/auth/passkeys-callback',
			'/timetable/pick',
		])('opens %s without the nav bar from the start', async (address) => {
			expect(await navBarWhileOpening(address)).toBe(false)
			expect(host().querySelector(BOTTOM_NAV)).toBeNull()
		})

		// @spec components/infrastructure/fan/web/global/bottom-nav-bar "The app is opened on another screen"
		it.each(['/settings', '/concerts/c1', '/no-such-page'])(
			'opens %s with the nav bar from the start',
			async (address) => {
				expect(await navBarWhileOpening(address)).toBe(true)
			},
		)

		// @spec components/infrastructure/fan/web/global/bottom-nav-bar "A signed-in fan opens the root address"
		it('opens the root address with the nav bar on a device that keeps a session', async () => {
			expect(await navBarWhileOpening('/', { keepsSession: true })).toBe(true)
		})

		it('opens the sign-in help screen for a guest', async () => {
			await go('sign-in-help')
			expect(displayedRoute()).toBe('sign-in-help-route')
			expect(headerTitle()).toBe('nav.signInHelp')
		})

		// @spec components/infrastructure/fan/web/global/page-header "A screen attaches under the chrome it shows"
		it.each([
			['welcome', 'discovery', true, true, 'nav.discovery'],
			['discovery', 'welcome', false, false, null],
			['settings', 'consent', false, true, null],
		])(
			'%s → %s: the page attaches with its header and nav bar already in place, titled once displayed',
			async (from, to, header, nav, title) => {
				await go(from)
				let seen: { header: boolean; nav: boolean } | null = null
				routeAttached.probe = (el) => {
					if (seen || !el.isConnected) return
					seen = {
						header: host().querySelector(PAGE_HEADER) != null,
						nav: host().querySelector(BOTTOM_NAV) != null,
					}
				}
				await go(to)
				expect(seen).toEqual({ header, nav })
				// After navigation-end the header names the displayed screen.
				expect(headerTitle()).toBe(title)
			},
		)

		it('shows the nav bar again when leaving a chrome-less route', async () => {
			await go('welcome')
			await go('settings')
			expect(host().querySelector(BOTTOM_NAV)).not.toBeNull()
		})
	})

	describe('page identity', () => {
		// @spec components/infrastructure/fan/web/global/page-header "Header title and active tab match the route shown"
		it('shows the displayed tab route’s title and highlights its tab', async () => {
			// Settings is not a tab: its header still reads the invariant tab
			// label `nav.settings`, and no tab is highlighted.
			// @spec components/infrastructure/fan/web/global/page-header "Japanese display keeps the English title"
			// @spec components/infrastructure/fan/web/global/bottom-nav-bar "Route outside every tab"
			await go('settings')
			expect(headerTitle()).toBe('nav.settings')
			expect(activeTabs()).toEqual([])

			await go('my-artists')
			expect(headerTitle()).toBe('nav.myArtists')
			expect(activeTabs()).toEqual(['my-artists'])

			await go('timetable')
			expect(headerTitle()).toBe('nav.timetable')
			expect(activeTabs()).toEqual(['timetable'])
		})

		// @spec components/infrastructure/fan/web/global/page-header "Japanese display keeps the English title"
		it('titles Settings "Settings" in Japanese, not 設定', async () => {
			await fixture.stop(true)
			fixture = await renderShell({ japanese: true })
			router = fixture.container.get(IRouter)
			await go('settings')
			expect(displayedRoute()).toBe('settings-route')
			expect(headerTitle()).toBe('Settings')
		})

		// @spec components/infrastructure/fan/web/global/page-header "A failed navigation leaves identity unchanged"
		it.each([
			[
				'cancelled by a guard',
				() => {
					myArtistsGuard.allow = false
				},
			],
			[
				'failed in a guard',
				() => {
					myArtistsGuard.fail = true
				},
			],
		])(
			'keeps the previous identity when the navigation is %s',
			async (_, block) => {
				await go('settings')
				block()

				// No write to the header or the tab highlight may happen while the
				// failing navigation runs.
				expect(await identityWritesDuring(() => go('my-artists'))).toBe(false)

				expect(displayedRoute()).toBe('settings-route')
				expect(headerTitle()).toBe('nav.settings')
				expect(activeTabs()).toEqual([])

				// Control: the same observation does see a navigation that succeeds.
				myArtistsGuard.allow = true
				myArtistsGuard.fail = false
				expect(await identityWritesDuring(() => go('my-artists'))).toBe(true)
			},
		)

		// @spec components/infrastructure/fan/web/global/page-header "A failed navigation leaves identity unchanged"
		it('keeps the previous identity when the route fails in its own loading, after the shell hook ran', async () => {
			await go('settings')
			myArtistsGuard.loadFail = true
			const shellRoute = fixture.container.get(IShellRoute)
			const loaded: (string | undefined)[] = []
			const titles = new Set<string | null>()
			const observer = new MutationObserver(() => titles.add(headerTitle()))
			observer.observe(host(), {
				subtree: true,
				childList: true,
				characterData: true,
			})
			myArtistsGuard.onLoading = () => loaded.push(shellRoute.data?.titleKey)

			await go('my-artists')
			// The router puts the previous route back after the failure
			// (`restorePreviousRouteTreeOnError`), in a navigation of its own;
			// the title is watched until then.
			await vi.waitFor(() => expect(displayedRoute()).toBe('settings-route'), {
				timeout: 1000,
			})
			await tasksSettled()
			observer.disconnect()

			// The route's own loading ran after ShellRouteHook had handed the
			// shell My Artists' data, and then failed.
			expect(loaded).toEqual(['nav.myArtists'])
			expect(headerTitle()).toBe('nav.settings')
			expect(activeTabs()).toEqual([])
			expect(host().querySelector(PAGE_HEADER)).not.toBeNull()
			expect(host().querySelector(BOTTOM_NAV)).not.toBeNull()
			expect(titles.has('nav.myArtists')).toBe(false)
			expect(captureError).toHaveBeenCalledWith(
				expect.anything(),
				'router_navigation_error',
			)
		})

		describe('a screen slower than the screen transition’s patience', () => {
			beforeEach(() => {
				vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
				myArtistsGuard.loadMs = 1500
			})
			afterEach(() => {
				vi.useRealTimers()
			})

			/**
			 * Navigate to My Artists and wait until its `loading` has started its
			 * timer: the router loads the route module in real time, so a clock
			 * advanced before that would leave the timer never firing.
			 */
			async function startSlowScreen() {
				const loading = new Promise<void>((started) => {
					myArtistsGuard.onLoading = started
				})
				const navigation = go('my-artists')
				await loading
				return { done: navigation }
			}

			// @spec components/infrastructure/fan/web/global/page-header "A slow screen keeps the shown screen's title"
			it('keeps the shown screen’s title and tab until the new one is displayed', async () => {
				await go('discovery')
				const navigation = await startSlowScreen()
				await vi.advanceTimersByTimeAsync(1400)
				expect(displayedRoute()).toBe('discovery-route')
				expect(headerTitle()).toBe('nav.discovery')
				expect(activeTabs()).toEqual(['discovery'])

				await vi.advanceTimersByTimeAsync(100)
				await navigation.done
				expect(displayedRoute()).toBe('my-artists-route')
				expect(headerTitle()).toBe('nav.myArtists')
				expect(activeTabs()).toEqual(['my-artists'])
			})

			// @spec components/infrastructure/fan/web/global/page-header "A slow screen keeps the shown screen's title"
			it('shows the header without a title when it appears ahead of the new screen', async () => {
				await go('welcome')
				const navigation = await startSlowScreen()
				await vi.advanceTimersByTimeAsync(1400)
				expect(displayedRoute()).toBe('welcome-route')
				expect(host().querySelector(PAGE_HEADER)).not.toBeNull()
				expect(headerTitle()).toBe('')

				await vi.advanceTimersByTimeAsync(100)
				await navigation.done
				expect(displayedRoute()).toBe('my-artists-route')
				expect(headerTitle()).toBe('nav.myArtists')
			})
		})

		// @spec components/infrastructure/fan/web/global/page-header "Redirects and the fallback route are reflected"
		// @spec components/infrastructure/fan/web/global/app-shell "404 fallback route"
		it.each([
			'no/such/page',
			'tickets/no-such-page',
			'concerts/e-1/no/such/page',
		])(
			'reflects the not-found fallback, not the requested path %s',
			async (path) => {
				await go('settings')
				await go(path)
				expect(displayedRoute()).toBe('not-found-route')
				const page = host().querySelector('au-viewport > *')
				expect(page?.querySelector('h1')?.textContent).toBe('404')
				expect(document.title).toContain('nav.notFound')
				expect(page?.querySelector('a')?.pathname).toBe('/timetable')
				expect(host().querySelector(PAGE_HEADER)).toBeNull()
				expect(host().querySelector(BOTTOM_NAV)).not.toBeNull()
				expect(activeTabs()).toEqual([])
			},
		)

		// @spec components/infrastructure/fan/web/global/page-header "Redirects and the fallback route are reflected"
		it('reflects the redirect target, not the requested path', async () => {
			await go('settings')
			await go('')
			expect(displayedRoute()).toBe('welcome-route')
			// Welcome hides the chrome, so neither the header nor a tab remains.
			expect(host().querySelector(PAGE_HEADER)).toBeNull()
			expect(host().querySelector(BOTTOM_NAV)).toBeNull()
		})

		// @spec components/infrastructure/fan/web/global/page-header "Routes without a page header"
		it.each([
			['concerts/e-1', 'Concert'],
			['consent', 'Privacy & Analytics'],
			['legal/terms', 'Terms of Service'],
			['legal/privacy', 'Privacy Policy'],
			['legal/licenses', 'Licenses & Credits'],
			['verify/callback', 'Identity Verification'],
			['no-such-page', 'Page Not Found'],
		])('renders no header on %s, and titles its tab', async (path, title) => {
			await fixture.stop(true)
			fixture = await renderShell({ japanese: true })
			router = fixture.container.get(IRouter)
			await go('settings')
			await go(path)
			expect(host().querySelector(BOTTOM_NAV)).not.toBeNull()
			expect(host().querySelector(PAGE_HEADER)).toBeNull()
			expect(document.title).toBe(`${title} | Liverty Music`)
		})
	})

	describe('single shell-hosted page header', () => {
		// @spec components/infrastructure/fan/web/global/page-header "The header stays while its title changes"
		it('keeps one header instance and updates its title in place', async () => {
			await go('settings')
			const header = host().querySelector(PAGE_HEADER)
			expect(header).not.toBeNull()

			await go('my-artists')
			expect(host().querySelectorAll(PAGE_HEADER)).toHaveLength(1)
			expect(host().querySelector(PAGE_HEADER)).toBe(header)
			expect(headerTitle()).toBe('nav.myArtists')
		})

		// @spec components/infrastructure/fan/web/global/page-header "A screen keeps its title while shown"
		it('sources the title from route configuration; no route authors a header', async () => {
			await go('tickets')
			expect(headerTitle()).toBe('nav.tickets')
			expect(host().querySelector(`au-viewport ${PAGE_HEADER}`)).toBeNull()

			const templates = import.meta.glob('../src/routes/**/*.html', {
				query: '?raw',
				import: 'default',
				eager: true,
			}) as Record<string, string>
			expect(Object.keys(templates).length).toBeGreaterThan(0)
			const authoring = Object.entries(templates)
				.filter(([, html]) =>
					/<page-header[\s>]/.test(html.replace(/<!--[\s\S]*?-->/g, '')),
				)
				.map(([file]) => file)
			expect(authoring).toEqual([])
		})
	})

	describe('addresses', () => {
		const path = () => window.location.pathname
		const tapTab = async (nav: string, to = `/${nav}`) => {
			host()
				.querySelector<HTMLAnchorElement>(`.nav-tab[data-nav="${nav}"]`)
				?.click()
			await vi.waitFor(() => expect(path()).toBe(to))
			await tasksSettled()
		}

		// @spec components/infrastructure/fan/web/route/timetable "The timetable's address"
		it('serves the timetable at /timetable', async () => {
			await go('settings')
			await tapTab('timetable')
			expect(displayedRoute()).toBe('timetable-route')
		})

		// @spec components/infrastructure/fan/web/route/my-artists "The screen's address"
		// @spec components/infrastructure/fan/web/route/tickets "The screen's address"
		// @spec stories/complete-onboarding "The Timetable tab below 100% stays on Discovery"
		it('keeps an onboarding fan on Discovery when the Timetable tab is tapped', async () => {
			Object.assign(fixture.container.get(IOnboardingService), {
				isOnboarding: true,
			})
			// jsdom has no popovers; the snack bar shows the message in one.
			Object.assign(HTMLElement.prototype, {
				showPopover: vi.fn(),
				hidePopover: vi.fn(),
			})
			const published = vi.fn()
			fixture.container.get(IEventAggregator).subscribe(Snack, published)
			await go('settings')
			await vi.waitFor(() =>
				expect(
					host().querySelector('.nav-tab[data-nav="timetable"]'),
				).not.toBeNull(),
			)

			await tapTab('timetable', '/discovery')

			expect(displayedRoute()).toBe('discovery-route')
			expect(published.mock.calls[0]?.[0].message).toBe(
				'discovery.progress.locked',
			)
			Reflect.deleteProperty(HTMLElement.prototype, 'showPopover')
			Reflect.deleteProperty(HTMLElement.prototype, 'hidePopover')
		})

		// @spec stories/complete-onboarding "The Timetable tab below 100% stays on Discovery"
		it.each(['another screen', 'the action menu'])(
			'leaves the fan who moved on to %s during the lookups alone',
			async (moved) => {
				Object.assign(fixture.container.get(IOnboardingService), {
					isOnboarding: true,
				})
				let answer = (_: unknown[]) => {}
				const listByArtist = vi.fn(
					() =>
						new Promise<unknown[]>((resolve) => {
							answer = resolve
						}),
				)
				Object.assign(fixture.container.get(IFollowStore), {
					followedCount: 1,
					followedArtists: [{ id: 'a' }],
				})
				Object.assign(fixture.container.get(IConcertStore), { listByArtist })
				const published = vi.fn()
				fixture.container.get(IEventAggregator).subscribe(Snack, published)
				await go('settings')
				host()
					.querySelector<HTMLAnchorElement>('.nav-tab[data-nav="timetable"]')
					?.click()
				await vi.waitFor(() => expect(listByArtist).toHaveBeenCalled())

				if (moved === 'another screen') {
					await go('tickets')
				} else {
					const menu = document.createElement('dialog')
					menu.setAttribute('popover', 'auto')
					host().append(menu)
					menu.dispatchEvent(
						Object.assign(new Event('toggle'), { newState: 'open' }),
					)
					menu.remove()
				}
				const stayed = path()
				answer([])
				await tasksSettled()
				await new Promise((resolve) => setTimeout(resolve))

				expect(path()).toBe(stayed)
				expect(published).not.toHaveBeenCalled()
			},
		)

		// @spec stories/complete-onboarding "The Timetable tab opens at 100%"
		it('opens the Timetable for an onboarding fan once it is ready', async () => {
			Object.assign(fixture.container.get(IOnboardingService), {
				isOnboarding: true,
			})
			Object.assign(fixture.container.get(IFollowStore), { followedCount: 5 })
			await go('settings')

			await tapTab('timetable')

			expect(displayedRoute()).toBe('timetable-route')
		})

		it.each([
			['my-artists', 'my-artists-route'],
			['tickets', 'tickets-route'],
		])('serves the %s tab at its own address', async (nav, route) => {
			await go('settings')
			await tapTab(nav)
			expect(displayedRoute()).toBe(route)
		})

		it.each([
			// @spec components/infrastructure/fan/web/route/concert "The page's address"
			['concerts/e-1', 'concert-route', '/concerts/e-1'],
			// @spec components/infrastructure/fan/web/route/settings "The screen's address"
			['settings', 'settings-route', '/settings'],
			// @spec components/infrastructure/fan/web/route/delete-account "The screen's address"
			[
				'settings/delete-account',
				'delete-account-route',
				'/settings/delete-account',
			],
			// @spec components/infrastructure/fan/web/route/resale-entries "The screen's address"
			['resale-entries', 'resale-entries-route', '/resale-entries'],
			// @spec components/infrastructure/fan/web/route/order "The screen's address"
			['orders/o-1', 'order-route', '/orders/o-1'],
			// @spec components/infrastructure/fan/web/route/welcome "The page's address"
			['', 'welcome-route', '/welcome'],
		])('opens %s as %s at %s', async (target, route, address) => {
			await go('discovery')
			await go(target)
			expect(displayedRoute()).toBe(route)
			expect(path()).toBe(address)
		})

		it.each([
			// @spec components/infrastructure/fan/web/route/timetable "The old address is gone"
			['dashboard'],
			// @spec components/infrastructure/fan/web/route/concert "The old address is gone"
			['events/e-1'],
			['passkey-recovery'],
			['verify-email'],
		])('shows the not-found screen at the old address /%s', async (old) => {
			await go('discovery')
			await go(old)
			expect(displayedRoute()).toBe('not-found-route')
		})
	})

	describe('document title', () => {
		beforeEach(async () => {
			await fixture.stop(true)
			fixture = await renderShell({ japanese: true })
			router = fixture.container.get(IRouter)
		})

		// @spec components/infrastructure/fan/web/global/page-header "Japanese display keeps the English title"
		it('shows "Checkout" in the header and the tab of checkout in Japanese', async () => {
			await go('concerts/e-1/checkout?stock=s-1')
			expect(displayedRoute()).toBe('checkout-route')
			expect(headerTitle()).toBe('Checkout')
			expect(document.title).toBe('Checkout | Liverty Music')
		})

		// @spec components/infrastructure/fan/web/global/page-header "A sheet does not change the title"
		it('titles the timetable with an open concert sheet "Timetable"', async () => {
			await go('timetable?concert=c-1')
			expect(displayedRoute()).toBe('timetable-route')
			expect(document.title).toBe('Timetable | Liverty Music')
		})

		it('gives the screens with a header the same English title in the tab', async () => {
			for (const [path, title] of [
				['tickets', 'Tickets'],
				['resale-entries', 'Resale Entries'],
				['concerts/e-1/resale-entries/new?stock=s-1', 'Resale Entry'],
				[
					'concerts/e-1/lottery-entries/new?sale=t-1&stock=s-1',
					'Lottery Entry',
				],
				['concerts/e-1/lottery-entries?sale=t-1', 'Lottery Entries'],
				['sign-in-help', "Can't Sign In"],
			]) {
				await go(path)
				expect(headerTitle()).toBe(title)
				expect(document.title).toBe(`${title} | Liverty Music`)
			}
		})
	})

	it('reports a failed navigation to the team and tells the fan', async () => {
		await go('settings')
		myArtistsGuard.fail = true
		await go('my-artists')
		expect(captureError).toHaveBeenCalledWith(
			expect.anything(),
			'router_navigation_error',
		)
		expect(showFailure).toHaveBeenCalledExactlyOnceWith(
			'failure.openScreen',
			expect.objectContaining({ message: 'guard failed' }),
		)
	})

	describe('FAB', () => {
		const fab = () => host().querySelector('action-menu')
		const itemIds = () =>
			fixture.container.get(IActionMenuService).actions.map((a) => a.id)

		// @spec components/infrastructure/fan/web/global/action-menu "Settings is the only item on Tickets"
		const pwaInstall = () =>
			fixture.container.get(IPwaInstallService) as unknown as {
				isOfferedInstalling: boolean
				startInstall: ReturnType<typeof vi.fn>
			}

		it('ends the launcher with Settings on every tab page, so Tickets shows the FAB', async () => {
			pwaInstall().isOfferedInstalling = false
			for (const tab of ['timetable', 'discovery', 'my-artists', 'tickets']) {
				await go(tab)
				expect(itemIds().at(-1)).toBe('settings')
			}
			// Tickets contributes no action of its own.
			expect(itemIds()).toEqual(['settings'])
			expect(fab()).not.toBeNull()
		})

		// @spec components/infrastructure/fan/web/global/action-menu "Add to home screen before Settings"
		it('offers Add to home screen directly before Settings while the fan is offered installing', async () => {
			await go('tickets')

			expect(itemIds()).toEqual(['add-to-home-screen', 'settings'])

			fixture.container
				.get(IActionMenuService)
				.actions.find((a) => a.id === 'add-to-home-screen')
				?.invoke()

			expect(pwaInstall().startInstall).toHaveBeenCalledWith('action_menu')
		})

		// @spec components/infrastructure/fan/web/global/action-menu "No Settings item outside the tabs"
		it.each(['settings', 'events/event-1', 'orders/order-1'])(
			'offers no Settings item on %s',
			async (path) => {
				await go('timetable')
				expect(itemIds()).toContain('settings')
				await go(path)
				expect(itemIds()).not.toContain('settings')
				// @spec components/infrastructure/fan/web/global/action-menu "action menu hidden when no actions are contributed"
				expect(fab()).toBeNull()
			},
		)

		// @spec components/infrastructure/fan/web/global/action-menu "Choosing Settings"
		it('displays Settings when the Settings item is chosen', async () => {
			await go('tickets')
			const item = fixture.container
				.get(IActionMenuService)
				.actions.find((a) => a.id === 'settings')
			item?.invoke()
			await new Promise((r) => setTimeout(r, 0))
			await tasksSettled()
			expect(displayedRoute()).toBe('settings-route')
		})

		// @spec components/infrastructure/fan/web/global/action-menu "action menu hidden while a bottom sheet is open"
		it('is not shown while any bottom sheet is open and returns when it closes', async () => {
			await go('discovery')
			const dispose = fixture.container.get(IActionMenuService).register({}, [
				{
					id: 'search',
					icon: 'search',
					labelKey: 'nav.discovery',
					kind: 'command',
					invoke: vi.fn(),
				},
			])
			await tasksSettled()
			expect(fab()).not.toBeNull()

			// A bottom sheet opens.
			const sheets = fixture.container.get(IBottomSheetTracker)
			const prompt = {}
			sheets.opened(prompt)
			await tasksSettled()
			expect(fab()).toBeNull()

			// A second sheet over it; closing one keeps the FAB hidden.
			const other = {}
			sheets.opened(other)
			sheets.closed(prompt)
			await tasksSettled()
			expect(fab()).toBeNull()

			sheets.closed(other)
			await tasksSettled()
			expect(fab()).not.toBeNull()
			dispose()
		})
	})

	// The shell decides whether the install banner is mounted; the banner then
	// shows while the app is not installed (pwa-install-service.spec.ts).
	describe('notification bell', () => {
		const bell = () => host().querySelector('[data-testid="notification-bell"]')
		const badge = () =>
			host().querySelector('[data-testid="notification-bell-badge"]')
		// A signed-in fan who has not finished onboarding: the install banner, whose cue
		// restarts through getAnimations() (absent in jsdom), stays out of the shell.
		const signedIn = {
			isAuthenticated: true,
			onboarding: { isOnboarding: false, isCompleted: false },
		}

		async function renderBellAt(state: ShellState) {
			await fixture.stop(true)
			fixture = await renderShell(state)
			router = fixture.container.get(IRouter)
			await go('tickets')
		}

		// @spec components/infrastructure/fan/web/global/page-header "Two unread"
		it('shows the unread count as a badge', async () => {
			await renderBellAt({ ...signedIn, unreadCount: 2 })
			expect(badge()?.textContent).toBe('2')
		})

		// @spec components/infrastructure/fan/web/global/page-header "All read"
		it('shows no badge when every notification is read', async () => {
			await renderBellAt({ ...signedIn, unreadCount: 0 })
			expect(bell()).not.toBeNull()
			expect(badge()).toBeNull()
		})

		// @spec components/infrastructure/fan/web/global/page-header "Guest"
		it('is not shown to a guest', async () => {
			await go('discovery')
			expect(headerTitle()).not.toBeNull()
			expect(bell()).toBeNull()
		})

		// @spec components/infrastructure/fan/web/global/page-header "Open the center"
		it('opens the notification center', async () => {
			await renderBellAt(signedIn)
			;(bell() as HTMLButtonElement).click()
			await tasksSettled()
			await vi.waitFor(() =>
				expect(displayedRoute()).toBe('notifications-route'),
			)
		})

		it('refreshes on start and when the app returns to the foreground', async () => {
			await renderBellAt(signedIn)
			await vi.waitFor(() =>
				expect(notificationStore.refresh).toHaveBeenCalledTimes(1),
			)
			document.dispatchEvent(new Event('visibilitychange'))
			expect(notificationStore.refresh).toHaveBeenCalledTimes(2)
		})
	})

	describe('opening a push notification', () => {
		const NOTIFICATION = '019a0000-0000-7000-8000-000000000001'

		async function renderSignedIn(isAuthenticated: boolean) {
			await fixture.stop(true)
			window.history.replaceState(null, '', '/')
			fixture = await renderShell({ isAuthenticated })
			router = fixture.container.get(IRouter)
			notificationStore.markRead.mockClear()
		}

		// @spec components/infrastructure/fan/web/global/service-worker "Open a lottery loss notification"
		it('marks it read for a signed-in fan and removes the parameter', async () => {
			await renderSignedIn(true)

			await go(`tickets?notification=${NOTIFICATION}`)

			await vi.waitFor(() =>
				expect(notificationStore.markRead).toHaveBeenCalledWith(NOTIFICATION),
			)
			expect(displayedRoute()).toBe('tickets-route')
			expect(window.location.search).toBe('')
		})

		it('shows the page without waiting for the marking to finish', async () => {
			await renderSignedIn(true)
			notificationStore.markRead.mockReturnValue(new Promise(() => {}))

			await go(`tickets?notification=${NOTIFICATION}`)

			expect(displayedRoute()).toBe('tickets-route')
		})

		it('marks it read when the open window is brought to the front', async () => {
			const serviceWorker = new EventTarget()
			Object.defineProperty(navigator, 'serviceWorker', {
				value: serviceWorker,
				configurable: true,
			})
			try {
				await renderSignedIn(true)
				await go('tickets')

				serviceWorker.dispatchEvent(
					new MessageEvent('message', {
						data: {
							type: 'notification-opened',
							notificationId: NOTIFICATION,
						},
					}),
				)

				await vi.waitFor(() =>
					expect(notificationStore.markRead).toHaveBeenCalledWith(NOTIFICATION),
				)
				expect(displayedRoute()).toBe('tickets-route')
			} finally {
				await fixture.stop(true)
				Reflect.deleteProperty(navigator, 'serviceWorker')
				fixture = await renderShell()
				router = fixture.container.get(IRouter)
			}
		})

		it('leaves it unread for a guest, and removes the parameter', async () => {
			await renderSignedIn(false)

			await go(`discovery?notification=${NOTIFICATION}`)

			await vi.waitFor(() => expect(window.location.search).toBe(''))
			expect(notificationStore.markRead).not.toHaveBeenCalled()
		})
	})

	describe('install offers', () => {
		async function renderAt(state: ShellState): Promise<void> {
			await fixture.stop(true)
			window.history.replaceState(null, '', '/')
			fixture = await renderShell(state)
			router = fixture.container.get(IRouter)
			await go('discovery')
		}

		// @spec components/infrastructure/fan/web/global/home-screen-install "Nothing at the bottom of the screen"
		it('fixes no install offer to the bottom of the screen', async () => {
			await renderAt({
				isAuthenticated: true,
				onboarding: { isOnboarding: false, isCompleted: true },
			})

			expect(host().querySelector('.prompt-card')).toBeNull()
		})

		// @spec components/infrastructure/fan/web/global/home-screen-install "No browser prompt"
		it('hosts the 開演準備 guide and the first-launch celebration for every offer', async () => {
			await renderAt({
				isAuthenticated: true,
				onboarding: { isOnboarding: false, isCompleted: true },
			})

			expect(host().querySelector('stage-setup-guide')).not.toBeNull()
			expect(host().querySelector('launch-celebration')).not.toBeNull()
		})

		// @spec components/infrastructure/fan/web/global/home-screen-install "Listener registered before auth-callback navigation"
		it('listens for the install prompt before the first route transition', async () => {
			await fixture.stop(true)
			window.history.replaceState(null, '', '/')
			const order: string[] = []
			const listen = window.addEventListener.bind(window)
			const spy = vi
				.spyOn(window, 'addEventListener')
				.mockImplementation((type, listener, options) => {
					if (type === 'beforeinstallprompt') order.push('listener')
					listen(type, listener, options)
				})
			fixture = await renderShell({
				realPwaInstall: true,
				onNavigationStart: () => order.push('navigation'),
			})
			spy.mockRestore()

			await vi.waitFor(() => expect(order).toContain('navigation'))
			expect(order[0]).toBe('listener')
			router = fixture.container.get(IRouter)
			await go('auth/callback')
			expect(displayedRoute()).toBe('sign-in-callback-route')
			// And a prompt fired on that route is kept: it opens on request.
			const prompt = vi.fn(async () => {})
			window.dispatchEvent(
				Object.assign(new Event('beforeinstallprompt'), {
					prompt,
					userChoice: Promise.resolve({ outcome: 'accepted' }),
				}),
			)
			await fixture.container.get(IPwaInstallService).install()
			expect(prompt).toHaveBeenCalledOnce()
		})

		describe('follow-limit sheet', () => {
			it('opens for a refusal that came before the sheet was loaded', async () => {
				await go('discovery')
				const shell = fixture.component as unknown as {
					followLimitSheetView: unknown
				}
				await vi.waitFor(() =>
					expect(shell.followLimitSheetView).not.toBeNull(),
				)
				// The sheet is not there yet, as when the fan is refused at once.
				shell.followLimitSheetView = null
				await tasksSettled()
				expect(host().querySelector('follow-limit-sheet')).toBeNull()

				fixture.container
					.get(IEventAggregator)
					.publish(
						new FollowLimitReached({ id: 'a1', name: 'Artist' } as Artist),
					)

				const sheetOpen = () => {
					const element = host().querySelector('follow-limit-sheet')
					return element
						? (CustomElement.for(element).viewModel as { open: boolean }).open
						: false
				}
				await vi.waitFor(() => expect(sheetOpen()).toBe(true))
			})
		})

		describe('start-up work', () => {
			it('imports the other screens only once the first screen has settled', async () => {
				await fixture.stop(true)
				window.history.replaceState(null, '', '/')
				// The route prefetch asks for an idle moment with this timeout.
				const prefetchAsks = () =>
					idle.mock.calls.filter(([, options]) => options?.timeout === 5000)
				const idle = vi.fn(
					(callback: IdleRequestCallback, _options?: IdleRequestOptions) => {
						setTimeout(
							() => callback({ didTimeout: true, timeRemaining: () => 0 }),
							0,
						)
						return 1
					},
				)
				vi.stubGlobal('requestIdleCallback', idle)
				let release: (() => void) | undefined
				fixture = await renderShell({ holdStartUp: (r) => (release = r) })
				router = fixture.container.get(IRouter)
				await go('discovery')

				expect(prefetchAsks()).toHaveLength(0)
				// The follow-limit sheet is not held: Discovery can need it at once.
				await vi.waitFor(() =>
					expect(
						(fixture.component as unknown as { followLimitSheetView: unknown })
							.followLimitSheetView,
					).not.toBeNull(),
				)
				release?.()
				await vi.waitFor(() => expect(prefetchAsks()).not.toHaveLength(0))
				vi.unstubAllGlobals()
			})
		})
	})
})

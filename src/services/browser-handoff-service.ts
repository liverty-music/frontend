import { DI, ILogger, observable, resolve } from 'aurelia'

import { isInstalledApp } from '../../shared/utils/is-installed-app'
import { IDocumentLocation } from '../adapter/browser/document-location'
import {
	detectInAppBrowser,
	type InAppBrowser,
} from '../adapter/browser/in-app-browser'
import { Events, IAnalyticsService } from '../lib/analytics/analytics-service'

/**
 * Android in-app browsers that pass an `intent:` address to the system, so the
 * app can open the default browser itself. Add an app only after a check on a
 * real phone: X, for one, answers it with an error.
 */
const ANDROID_APPS_THAT_OPEN_INTENTS: ReadonlySet<string> = new Set(['youtube'])

/**
 * Android in-app browsers whose menu button sits in a bar at the bottom; the
 * others have it at the top right. Seen on a real phone (X, 2026-12-11).
 */
const ANDROID_APPS_WITH_THE_MENU_AT_THE_BOTTOM: ReadonlySet<string> = new Set([
	'twitter',
])

/** What the entrance screen shows. */
export interface BrowserHandoffGate {
	readonly browser: InAppBrowser
	/** The address the visitor arrived with, campaign values included. */
	readonly address: string
	/** True where the app can open the browser; elsewhere the visitor does. */
	readonly opensBrowser: boolean
	/** Where the in-app browser's menu button is. */
	readonly menuAt: 'top' | 'bottom'
}

export const IBrowserHandoffService =
	DI.createInterface<IBrowserHandoffService>('IBrowserHandoffService', (x) =>
		x.singleton(BrowserHandoffService),
	)

export interface IBrowserHandoffService extends BrowserHandoffService {}

/**
 * Keeps the app out of in-app browsers, where follows are lost, passkeys do not
 * work and the app cannot be installed (OpenSpec `global/browser-handoff`).
 * `BrowserHandoffHook` asks before a screen loads; the shell's
 * `<browser-handoff-gate>` shows {@link gate}.
 */
export class BrowserHandoffService {
	private readonly analytics = resolve(IAnalyticsService)
	private readonly location = resolve(IDocumentLocation)
	private readonly logger = resolve(ILogger).scopeTo('BrowserHandoffService')

	/** Read at construction, at boot, before the router rewrites it. */
	private readonly arrival = window.location.href

	/** True once a screen that loads in an in-app browser has been let through. */
	private exemptShown = false

	/** The entrance screen, or null. Once set it stays for the page's life. */
	@observable public gate: BrowserHandoffGate | null = null

	/** Notes that a screen exempt from the entrance screen is loading. */
	public letThrough(): void {
		this.exemptShown = true
	}

	/**
	 * Whether this browser must hand the visitor over instead of showing the
	 * screen asked for. The first call that says so opens the entrance screen
	 * and, where the app can, the default browser.
	 *
	 * After an exempt screen it loads the app's top address first: the page's
	 * address is then that screen's (a sign-in callback's works only once), and
	 * it is what the visitor would take to the other browser.
	 */
	public blocks(): boolean {
		if (this.gate) return true
		const browser = detectInAppBrowser(
			navigator.userAgent,
			isInstalledApp(),
			navigator.maxTouchPoints,
		)
		if (!browser) return false
		if (this.exemptShown) {
			this.location.assign('/')
			return true
		}

		const opensBrowser =
			browser.platform === 'android' &&
			ANDROID_APPS_THAT_OPEN_INTENTS.has(browser.app)
		this.logger.info('Handing over to the usual browser', { app: browser.app })
		this.analytics.capture(Events.BrowserHandoffShown, { app: browser.app })
		const menuAt =
			browser.platform === 'android' &&
			ANDROID_APPS_WITH_THE_MENU_AT_THE_BOTTOM.has(browser.app)
				? 'bottom'
				: 'top'
		this.gate = { browser, address: this.arrival, opensBrowser, menuAt }
		if (opensBrowser) this.location.assign(androidIntentUrl(this.arrival))
		return true
	}

	/** The visitor's tap on the button that opens the default browser. */
	public openInBrowser(): void {
		if (!this.gate?.opensBrowser) return
		this.analytics.capture(Events.BrowserHandoffChosen, {
			choice: 'open_in_browser',
		})
		this.location.assign(androidIntentUrl(this.gate.address))
	}

	public recordCopy(): void {
		this.analytics.capture(Events.BrowserHandoffChosen, {
			choice: 'copy_address',
		})
	}
}

/**
 * An Android `intent:` address that opens `href` in the default browser. No
 * `package`, so it does not force Chrome; no `browser_fallback_url`, which
 * would reload the page here and ask again, over and over.
 */
export function androidIntentUrl(href: string): string {
	const url = new URL(href)
	return `intent://${url.host}${url.pathname}${url.search}#Intent;scheme=https;action=android.intent.action.VIEW;end`
}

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
 * What a URL carries to have LINE open it in the external browser, on Android
 * and iOS ("Opening a URL in an external browser",
 * https://developers.line.biz/en/docs/line-login/using-line-url-scheme/).
 */
const LINE_EXTERNAL_BROWSER = 'openExternalBrowser=1'

/** What the entrance screen shows. */
export interface BrowserHandoffGate {
	readonly browser: InAppBrowser
	/** The address the visitor arrived with, campaign values included. */
	readonly address: string
	/**
	 * Where the page goes to have the usual browser opened, or null where it
	 * cannot and the visitor opens it by hand.
	 */
	readonly opener: string | null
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

		this.logger.info('Handing over to the usual browser', { app: browser.app })
		this.analytics.capture(Events.BrowserHandoffShown, { app: browser.app })
		const opener = openerFor(browser, this.arrival)
		this.gate = {
			browser,
			address: withoutLineRequest(this.arrival),
			opener,
		}
		this.open(this.gate)
		return true
	}

	/** The visitor's tap on the button that opens the default browser. */
	public openInBrowser(): void {
		if (!this.gate?.opener) return
		this.analytics.capture(Events.BrowserHandoffChosen, {
			choice: 'open_in_browser',
		})
		this.open(this.gate)
	}

	/**
	 * Goes where the usual browser is opened from. LINE may answer by loading the
	 * page again, so its request takes this page's place in the history: back
	 * would otherwise return here and ask once more.
	 */
	private open({ browser, opener }: BrowserHandoffGate): void {
		if (!opener) return
		if (browser.app === 'line') this.location.replace(opener)
		else this.location.assign(opener)
	}

	public recordCopy(): void {
		this.analytics.capture(Events.BrowserHandoffChosen, {
			choice: 'copy_address',
		})
	}
}

/**
 * The address that has the in-app browser open `arrival` in the usual browser,
 * or null where none does. LINE answers by opening the browser; where it loads
 * the page again instead, the request is in the arrival address, and asking
 * once more would go round in circles.
 */
function openerFor(browser: InAppBrowser, arrival: string): string | null {
	if (browser.app === 'line') {
		return hasLineRequest(arrival) ? null : withLineRequest(arrival)
	}
	const passesIntents =
		browser.platform === 'android' &&
		ANDROID_APPS_THAT_OPEN_INTENTS.has(browser.app)
	return passesIntents ? androidIntentUrl(arrival) : null
}

// The query is edited as text: URLSearchParams would write the visitor's own
// values anew (`%20` as `+`).
function queryParts(url: URL): string[] {
	return url.search.slice(1).split('&').filter(Boolean)
}

function hasLineRequest(href: string): boolean {
	return queryParts(new URL(href)).includes(LINE_EXTERNAL_BROWSER)
}

function withLineRequest(href: string): string {
	const url = new URL(href)
	url.search = [...queryParts(url), LINE_EXTERNAL_BROWSER].join('&')
	return url.href
}

/** The address without what the app added to it to ask LINE. */
function withoutLineRequest(href: string): string {
	if (!hasLineRequest(href)) return href
	const url = new URL(href)
	url.search = queryParts(url)
		.filter((part) => part !== LINE_EXTERNAL_BROWSER)
		.join('&')
	return url.href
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

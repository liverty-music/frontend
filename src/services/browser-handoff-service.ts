import { DI, ILogger, observable, resolve } from 'aurelia'
import {
	detectInAppBrowser,
	type InAppBrowser,
} from '../adapter/browser/in-app-browser'
import { IDocumentLocation } from '../adapter/browser/document-location'
import { loadFollows } from '../adapter/storage/guest-storage'
import { Events, IAnalyticsService } from '../lib/analytics/analytics-service'
import { isInstalledApp } from '../util/is-installed-app'
import type { BrowserHandoffTrigger } from './analytics-events'
import { IAuthService } from './auth-service'

/**
 * Android in-app browsers that keep an `intent:` address to themselves instead
 * of passing it to the system: for them the dialog shows the steps, as on iOS.
 * Empty until a check on a real phone finds one.
 */
export const APPS_THAT_KEEP_INTENT_ADDRESSES = new Set<string>()

/** What the handoff dialog shows. */
export interface BrowserHandoffRequest {
	readonly browser: InAppBrowser
	/** `offer`: the two choices. `steps`: how to open the page by hand. */
	readonly step: 'offer' | 'steps'
}

export const IBrowserHandoffService =
	DI.createInterface<IBrowserHandoffService>('IBrowserHandoffService', (x) =>
		x.singleton(BrowserHandoffService),
	)

export interface IBrowserHandoffService extends BrowserHandoffService {}

/**
 * Offers a guest in an app's in-app browser the usual browser before their
 * first follow, because a guest's follows stay in the browser they were made in
 * (OpenSpec `global/browser-handoff`). The app shell's
 * `<browser-handoff-dialog>` shows {@link request}.
 */
export class BrowserHandoffService {
	private readonly auth = resolve(IAuthService)
	private readonly analytics = resolve(IAnalyticsService)
	private readonly location = resolve(IDocumentLocation)
	private readonly logger = resolve(ILogger).scopeTo('BrowserHandoffService')

	/** The open dialog, or null. */
	@observable public request: BrowserHandoffRequest | null = null

	/** Once per visit: a field, so a new page load may ask again. */
	private offered = false
	private pending: Promise<void> | null = null
	private proceed: (() => void) | null = null
	private choseBrowser = false

	/**
	 * Call before a guest's `[Get Started]` or follow takes effect. Resolves
	 * when the tap should proceed: at once when no dialog is due, else when the
	 * guest chooses to continue here. A guest who leaves for the usual browser
	 * never resolves it.
	 */
	public confirm(trigger: BrowserHandoffTrigger): Promise<void> {
		if (this.pending) return this.pending
		if (this.offered || this.auth.isAuthenticated || loadFollows().length) {
			return Promise.resolve()
		}
		const browser = detectInAppBrowser(navigator.userAgent, isInstalledApp())
		if (!browser) return Promise.resolve()

		this.offered = true
		this.logger.info('Offering the usual browser', { app: browser.app })
		this.analytics.capture(Events.BrowserHandoffShown, {
			app: browser.app,
			trigger,
		})
		this.pending = new Promise<void>((resolve) => {
			this.proceed = resolve
		})
		this.request = { browser, step: 'offer' }
		return this.pending
	}

	/**
	 * Open this address in the usual browser: on Android by handing it to the
	 * system, elsewhere (a web page cannot open Safari) by showing the steps.
	 */
	public openInBrowser(): void {
		const request = this.request
		if (!request) return
		if (!this.choseBrowser) {
			this.choseBrowser = true
			this.analytics.capture(Events.BrowserHandoffChosen, {
				choice: 'open_in_browser',
			})
		}
		const { platform, app } = request.browser
		if (platform === 'android' && !APPS_THAT_KEEP_INTENT_ADDRESSES.has(app)) {
			// The dialog stays: an app that swallows the navigation leaves the
			// guest able to choose again.
			this.location.assign(androidIntentUrl(window.location.href))
			return
		}
		this.request = { ...request, step: 'steps' }
	}

	/** Close the dialog and let the tap that opened it proceed. */
	public continueHere(): void {
		if (!this.request) return
		this.analytics.capture(Events.BrowserHandoffChosen, { choice: 'continue' })
		this.request = null
		const proceed = this.proceed
		this.proceed = null
		this.pending = null
		proceed?.()
	}
}

/**
 * An Android `intent:` address that opens `href` in the default browser. No
 * `package`, so it does not force Chrome; the fallback reloads the page here
 * when nothing handles the intent.
 */
export function androidIntentUrl(href: string): string {
	const url = new URL(href)
	return [
		`intent://${url.host}${url.pathname}${url.search}#Intent`,
		'scheme=https',
		'action=android.intent.action.VIEW',
		`S.browser_fallback_url=${encodeURIComponent(url.href)}`,
		'end',
	].join(';')
}

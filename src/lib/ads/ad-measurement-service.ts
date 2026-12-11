import { IRouterEvents } from '@aurelia/router'
import { DI, IEventAggregator, ILogger, resolve } from 'aurelia'
import {
	clearPendingConversion,
	loadPendingConversion,
	markConversionReported,
	savePendingConversion,
	wasConversionReported,
} from '../../adapter/storage/ad-conversion-storage'
import { IAppConfig } from '../../config/app-config'
import { ConsentChanged } from '../consent/consent-changed'
import { IConsentService } from '../consent/consent-service'
import { configuredGoogleTag } from './google-tag'

/**
 * Screens whose address carries a one-time code. The tag sends the address of
 * the page it runs on, so it is neither loaded nor called there.
 */
const SCREENS_WITH_CODES = new Set([
	'/auth/callback',
	'/auth/passkeys-callback',
	'/verify/callback',
	'/verify-email',
])

export const IAdMeasurementService = DI.createInterface<IAdMeasurementService>(
	'IAdMeasurementService',
	(x) => x.singleton(AdMeasurementService),
)

export interface IAdMeasurementService extends AdMeasurementService {}

/**
 * Tells Google Ads that a visitor from its ads signed up, through the Google
 * tag (OpenSpec `global/ad-measurement`). The tag follows the Analytics setting
 * and loads when usage analytics may ({@link open}).
 */
export class AdMeasurementService {
	private readonly consent = resolve(IConsentService)
	private readonly logger = resolve(ILogger).scopeTo('AdMeasurementService')
	private readonly tag = configuredGoogleTag(resolve(IAppConfig))

	private opened = false
	private requested = false
	private loaded = false

	public constructor() {
		resolve(IEventAggregator).subscribe(ConsentChanged, (event) =>
			this.handleConsentChanged(event.state.analytics),
		)
		resolve(IRouterEvents).subscribe('au:router:navigation-end', () =>
			this.sync(),
		)
	}

	/** Whether the configuration names the tag. */
	public get configured(): boolean {
		return this.tag !== null
	}

	/**
	 * Called once the first screen is drawn and usage analytics may load (on
	 * Discovery, after its first artist name).
	 */
	public open(): void {
		this.opened = true
		this.sync()
	}

	/**
	 * Report that this visit's sign-up created the account `userId`: once the
	 * tag has loaded, once per account. The id stays on this device.
	 */
	public signUpCompleted(userId: string): void {
		if (!this.consent.analytics) return
		savePendingConversion(userId)
		this.sync()
	}

	/** Load the tag if it may load now, and report what is waiting. */
	private sync(): void {
		if (!this.tag || !this.opened || !this.consent.analytics) return
		if (SCREENS_WITH_CODES.has(window.location.pathname)) return
		if (this.loaded) this.reportPending()
		else if (!this.requested) this.load()
	}

	private load(): void {
		const tag = this.tag
		if (!tag) return
		this.requested = true
		tag.setup()
		const script = document.createElement('script')
		script.async = true
		script.src = tag.src
		script.addEventListener('load', () => {
			this.loaded = true
			// Turned off while the script was on its way.
			if (!this.consent.analytics) tag.setAllowed(false)
			this.sync()
		})
		script.addEventListener('error', () => {
			// An ad blocker, usually.
			this.logger.debug('The Google tag did not load')
		})
		document.head.append(script)
	}

	private reportPending(): void {
		const userId = loadPendingConversion()
		if (userId === null || wasConversionReported(userId)) return
		markConversionReported(userId)
		this.tag?.reportSignUp()
	}

	private handleConsentChanged(analytics: boolean): void {
		if (this.loaded) this.tag?.setAllowed(analytics)
		// Turned on again: the tag loads, or resumes, from the next screen on.
		if (!analytics) clearPendingConversion()
	}
}

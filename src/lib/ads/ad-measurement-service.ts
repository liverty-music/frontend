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
import { type AdTag, configuredAdTags } from './ad-tags'

/**
 * Screens whose address carries a one-time code. A tag sends the address of the
 * page it runs on, so none is loaded or called there.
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
 * Tells Google and X that a visitor from their ads signed up, through their own
 * tags (OpenSpec `global/ad-measurement`). The tags follow the Analytics
 * setting and load when usage analytics may ({@link open}).
 */
export class AdMeasurementService {
	private readonly consent = resolve(IConsentService)
	private readonly logger = resolve(ILogger).scopeTo('AdMeasurementService')
	private readonly tags: AdTag[] = configuredAdTags(resolve(IAppConfig))

	private opened = false
	private readonly requested = new Set<AdTag>()
	private readonly loaded = new Set<AdTag>()

	public constructor() {
		resolve(IEventAggregator).subscribe(ConsentChanged, (event) =>
			this.handleConsentChanged(event.state.analytics),
		)
		resolve(IRouterEvents).subscribe('au:router:navigation-end', () =>
			this.sync(),
		)
	}

	/** Whether the configuration names any tag. */
	public get configured(): boolean {
		return this.tags.length > 0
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
	 * Report that this visit's sign-up created the account `userId`: through
	 * each tag as it loads, once per account. The id stays on this device.
	 */
	public signUpCompleted(userId: string): void {
		if (!this.consent.analytics) return
		savePendingConversion(userId)
		this.sync()
	}

	/** Load the tags that may load now, and report what is waiting. */
	private sync(): void {
		if (!this.opened || !this.consent.analytics) return
		if (SCREENS_WITH_CODES.has(window.location.pathname)) return
		for (const tag of this.tags) {
			if (this.loaded.has(tag)) this.reportPending(tag)
			else if (!this.requested.has(tag)) this.load(tag)
		}
	}

	private load(tag: AdTag): void {
		this.requested.add(tag)
		tag.setup()
		const script = document.createElement('script')
		script.async = true
		script.src = tag.src
		script.addEventListener('load', () => {
			this.loaded.add(tag)
			// Turned off while the script was on its way.
			if (!this.consent.analytics) tag.setAllowed(false)
			this.sync()
		})
		script.addEventListener('error', () => {
			// An ad blocker, usually. The other tag is not held back.
			this.logger.debug('Ad tag did not load', { tag: tag.name })
		})
		document.head.append(script)
	}

	private reportPending(tag: AdTag): void {
		const userId = loadPendingConversion()
		if (userId === null || wasConversionReported(tag.name, userId)) return
		markConversionReported(tag.name, userId)
		tag.reportSignUp()
	}

	private handleConsentChanged(analytics: boolean): void {
		for (const tag of this.loaded) tag.setAllowed(analytics)
		// Turned on again: the tags load, or resume, from the next screen on.
		if (!analytics) clearPendingConversion()
	}
}

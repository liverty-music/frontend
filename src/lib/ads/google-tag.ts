/**
 * The Google tag (`gtag.js`): what it needs on the page before its script
 * arrives, how it reports a Google Ads sign-up conversion, and how it is told to
 * stop.
 */

import type { AppConfig } from '../../config/app-config'

export interface GoogleTag {
	/** The tag's script. */
	readonly src: string
	/** Queue the tag's start-up calls; the script replays them when it runs. */
	setup(): void
	/** Report one sign-up conversion, with nothing that identifies the fan. */
	reportSignUp(): void
	/** Tell the running tag that Analytics was turned off, or on again. */
	setAllowed(allowed: boolean): void
}

type Queued = (...args: unknown[]) => void

interface TagWindow {
	dataLayer?: unknown[]
	gtag?: Queued
	[disableFlag: `ga-disable-${string}`]: boolean | undefined
}

const tagWindow = (): TagWindow => window as unknown as TagWindow

/** The tag the configuration names, or null when an id is missing. */
export function configuredGoogleTag(config: AppConfig): GoogleTag | null {
	const tagId = config.googleAdsTagId
	const conversionLabel = config.googleAdsSignUpConversionLabel
	if (!tagId || !conversionLabel) return null

	const gtag: Queued = (...args) => tagWindow().gtag?.(...args)
	return {
		src: `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(tagId)}`,
		setup() {
			const w = tagWindow()
			w.dataLayer ??= []
			// Google's snippet: the script reads `arguments` objects, not arrays.
			w.gtag ??= function () {
				// biome-ignore lint/complexity/noArguments: see above.
				w.dataLayer?.push(arguments)
			}
			gtag('js', new Date())
			gtag('config', tagId)
		},
		reportSignUp() {
			gtag('event', 'conversion', {
				send_to: `${tagId}/${conversionLabel}`,
			})
		},
		setAllowed(allowed) {
			// A script cannot be unloaded: Google's consent update stops it
			// using and storing ad data, and the flag stops it sending.
			tagWindow()[`ga-disable-${tagId}`] = !allowed
			const state = allowed ? 'granted' : 'denied'
			gtag('consent', 'update', {
				ad_storage: state,
				ad_user_data: state,
				ad_personalization: state,
				analytics_storage: state,
			})
		},
	}
}

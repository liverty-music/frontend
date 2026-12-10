/**
 * The two ad platforms' own tags: what each needs on the page before its script
 * arrives, how it reports a sign-up, and how it is told to stop.
 */

import type { AppConfig } from '../../config/app-config'

export interface AdTag {
	readonly name: 'google' | 'x'
	/** The platform's script. */
	readonly src: string
	/** Queue the tag's start-up calls; the script replays them when it runs. */
	setup(): void
	/** Report one sign-up conversion, with nothing that identifies the fan. */
	reportSignUp(): void
	/** Tell a running tag that Analytics was turned off, or on again. */
	setAllowed(allowed: boolean): void
}

type Queued = (...args: unknown[]) => void

interface TagWindow {
	dataLayer?: unknown[]
	gtag?: Queued
	twq?: Queued & { queue?: unknown[]; exe?: Queued; version?: string }
	[disableFlag: `ga-disable-${string}`]: boolean | undefined
}

const tagWindow = (): TagWindow => window as unknown as TagWindow

/** The Google tag (`gtag.js`) with a Google Ads conversion. */
function googleTag(tagId: string, conversionLabel: string): AdTag {
	const gtag: Queued = (...args) => tagWindow().gtag?.(...args)
	return {
		name: 'google',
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

/**
 * What the X Pixel does by itself unless told not to: read email addresses,
 * phone numbers and names out of the page's forms, send events of its own, and
 * read the events other tags push to `dataLayer`. All are turned off: a report
 * carries nothing that identifies the fan, and only a sign-up is reported.
 */
const X_AUTOMATIC_FEATURES = [
	'autoAdvancedMatching',
	'autoConfig',
	'dataLayerTracking',
	'autoDwellTracking',
]

/** The X Pixel (`uwt.js`). */
function xPixel(pixelId: string, signUpEventId: string): AdTag {
	const twq: Queued = (...args) => tagWindow().twq?.(...args)
	return {
		name: 'x',
		src: 'https://static.ads-twitter.com/uwt.js',
		setup() {
			const w = tagWindow()
			if (!w.twq) {
				// X's base code: a queue the script replays.
				const stub: NonNullable<TagWindow['twq']> = function () {
					// biome-ignore lint/complexity/noArguments: X's snippet.
					const args = arguments
					if (stub.exe) {
						stub.exe(...Array.from(args))
					} else {
						stub.queue?.push(args)
					}
				}
				stub.version = '1.1'
				stub.queue = []
				w.twq = stub
			}
			for (const feature of X_AUTOMATIC_FEATURES) {
				twq('set', feature, 'false', pixelId)
			}
			twq('config', pixelId)
		},
		reportSignUp() {
			twq('event', signUpEventId, {})
		},
		// The pixel has no consent call: it sends only when called (its own
		// events are off), and the app stops calling it.
		setAllowed() {},
	}
}

/** The tags the configuration names; a tag with an id missing is left out. */
export function configuredAdTags(config: AppConfig): AdTag[] {
	const tags: AdTag[] = []
	if (config.googleAdsTagId && config.googleAdsSignUpConversionLabel) {
		tags.push(
			googleTag(config.googleAdsTagId, config.googleAdsSignUpConversionLabel),
		)
	}
	if (config.xPixelId && config.xSignUpEventId) {
		tags.push(xPixel(config.xPixelId, config.xSignUpEventId))
	}
	return tags
}

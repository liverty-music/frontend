/**
 * Whether the page runs in the in-app browser of a social or messaging app, as
 * the browser identifies itself in its user agent (no browser API says so).
 */

import InAppSpy from 'inapp-spy'

export interface InAppBrowser {
	/**
	 * Which app: `inapp-spy`'s key (`twitter`, `instagram`, `facebook`, `line`,
	 * `tiktok`, ...), `youtube`, or `unknown` for a web view that names no app.
	 */
	readonly app: string
	/** Every platform other than Android is handled as iOS. */
	readonly platform: 'android' | 'ios'
}

/**
 * `inapp-spy` has no entry for YouTube, so its web view reads as an unnamed one.
 * Neither Google nor the library documents the token, so this matches the app's
 * name anywhere in the user agent.
 */
const YOUTUBE = /youtube/i

/**
 * The in-app browser the page runs in, or null in a usual browser.
 *
 * @param installed - Whether the app runs from the home screen. An installed
 * app on iOS sends the same user agent as a web view (no `Safari/` token), and
 * it is not an in-app browser.
 */
export function detectInAppBrowser(
	userAgent: string,
	installed: boolean,
): InAppBrowser | null {
	if (installed || !userAgent) return null
	const spied = InAppSpy({ ua: userAgent })
	const youtube = YOUTUBE.test(userAgent)
	if (!spied.isInApp && !youtube) return null
	return {
		app: youtube ? 'youtube' : (spied.appKey ?? 'unknown'),
		platform: /android/i.test(userAgent) ? 'android' : 'ios',
	}
}

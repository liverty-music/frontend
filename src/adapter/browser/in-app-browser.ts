/**
 * Whether the page runs in the in-app browser of a social or messaging app, as
 * the browser identifies itself in its user agent (no browser API says so).
 */

import InAppSpy from 'inapp-spy'

export interface InAppBrowser {
	/**
	 * Which app: `inapp-spy`'s key (`twitter`, `instagram`, `facebook`, `line`,
	 * `tiktok`, ...) or `youtube`.
	 */
	readonly app: string
	readonly platform: 'android' | 'ios'
}

/**
 * `inapp-spy` has no entry for YouTube, so its web view reads as an unnamed one.
 * Neither Google nor the library documents the token, so this matches the app's
 * name anywhere in the user agent.
 */
const YOUTUBE = /youtube/i

/** Phones and tablets; a desktop has no in-app browser to leave. */
const MOBILE = /android|iphone|ipad|ipod/i

/** iPadOS names a Mac in its user agent; only a Mac has no touch screen. */
const MACINTOSH = /macintosh/i

/**
 * The in-app browser the page runs in, or null. A web view that names no app is
 * null too: the app keeps in-app visitors out, so a guess would lock out a
 * visitor whose browser is merely unusual.
 *
 * @param installed - Whether the app runs from the home screen. An installed
 * app on iOS sends the same user agent as a web view (no `Safari/` token), and
 * it is not an in-app browser.
 * @param touchPoints - `navigator.maxTouchPoints`.
 */
export function detectInAppBrowser(
	userAgent: string,
	installed: boolean,
	touchPoints: number,
): InAppBrowser | null {
	const ipad = MACINTOSH.test(userAgent) && touchPoints > 1
	if (installed || !(MOBILE.test(userAgent) || ipad)) return null
	const app = YOUTUBE.test(userAgent)
		? 'youtube'
		: InAppSpy({ ua: userAgent }).appKey
	if (!app) return null
	return { app, platform: /android/i.test(userAgent) ? 'android' : 'ios' }
}

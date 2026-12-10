/**
 * Persistence adapter for the address and referrer this tab arrived with,
 * while the analytics library has not loaded yet. A fan can leave for hosted
 * login before it loads, and the return address carries no campaign
 * (OpenSpec `global/analytics`, "Campaign values travel as their own
 * properties").
 *
 * sessionStorage, not localStorage: the return from hosted login lands in the
 * same tab.
 */

const KEY = 'analytics:landing-visit'

/** Where a visit arrived: the page's first address and referrer. */
export interface LandingVisit {
	readonly url: string
	/** `document.referrer`; empty for a direct visit. */
	readonly referrer: string
}

/** Keep the arrival, unless an earlier one of this tab is still waiting. */
export function keepLandingVisit(visit: LandingVisit): void {
	try {
		if (sessionStorage.getItem(KEY) !== null) return
		sessionStorage.setItem(KEY, JSON.stringify(visit))
	} catch {
		// Private mode or blocked storage: only this page load knows it.
	}
}

/** The kept arrival, removed so it is reported once; null when there is none. */
export function takeLandingVisit(): LandingVisit | null {
	try {
		const raw = sessionStorage.getItem(KEY)
		sessionStorage.removeItem(KEY)
		if (raw === null) return null
		const { url, referrer } = JSON.parse(raw) as Partial<LandingVisit>
		if (typeof url !== 'string' || typeof referrer !== 'string') return null
		return { url, referrer }
	} catch {
		return null
	}
}

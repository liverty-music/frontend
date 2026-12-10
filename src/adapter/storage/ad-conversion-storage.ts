/**
 * Persistence adapter for the sign-up conversion the ad tags report.
 *
 * The pending account lives in sessionStorage: it is dropped with the visit, so
 * a tag that never loads (an ad blocker) leaves nothing behind. What each tag
 * has reported lives in localStorage, so a reload or a later visit never
 * reports the same account twice.
 */

const PENDING_KEY = 'adConversion.pending'

const reportedKey = (tag: string, userId: string): string =>
	`adConversion.reported:${tag}:${userId}`

export function savePendingConversion(userId: string): void {
	try {
		sessionStorage.setItem(PENDING_KEY, userId)
	} catch {
		// Blocked storage: the conversion goes unreported, never doubled.
	}
}

/** The account whose sign-up is still to report in this visit, else null. */
export function loadPendingConversion(): string | null {
	try {
		return sessionStorage.getItem(PENDING_KEY)
	} catch {
		return null
	}
}

export function clearPendingConversion(): void {
	try {
		sessionStorage.removeItem(PENDING_KEY)
	} catch {
		// Nothing was kept.
	}
}

export function wasConversionReported(tag: string, userId: string): boolean {
	try {
		return localStorage.getItem(reportedKey(tag, userId)) !== null
	} catch {
		return true
	}
}

export function markConversionReported(tag: string, userId: string): void {
	try {
		localStorage.setItem(reportedKey(tag, userId), 'true')
	} catch {
		// Private mode: the pending entry ends with the visit.
	}
}

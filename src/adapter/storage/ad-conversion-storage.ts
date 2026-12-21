/**
 * Persistence adapter for the sign-up conversion the Google tag reports.
 *
 * The pending account lives in sessionStorage: it is dropped with the visit, so
 * a tag that never loads (an ad blocker) leaves nothing behind. Which accounts
 * were reported lives in localStorage, so a reload or a later visit never
 * reports the same account twice.
 */

const PENDING_KEY = 'adConversion.pending'

const reportedKey = (userId: string): string =>
	`adConversion.reported:${userId}`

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

export function wasConversionReported(userId: string): boolean {
	try {
		return localStorage.getItem(reportedKey(userId)) !== null
	} catch {
		return true
	}
}

export function markConversionReported(userId: string): void {
	try {
		localStorage.setItem(reportedKey(userId), 'true')
	} catch {
		// Private mode: the pending entry ends with the visit.
	}
}

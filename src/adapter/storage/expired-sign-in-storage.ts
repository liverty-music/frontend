/**
 * Whether the fan still has to be told that their sign-in expired. The app
 * ends such a session just before it replaces the document, so the fact has to
 * outlive it. sessionStorage: it concerns this tab, and is gone with it.
 */
const SS_KEY = 'auth.expired'

export function markSignInExpired(): void {
	try {
		sessionStorage.setItem(SS_KEY, '1')
	} catch {
		// Storage unavailable: the fan finds Welcome without the reason.
	}
}

export function isSignInExpired(): boolean {
	try {
		return sessionStorage.getItem(SS_KEY) !== null
	} catch {
		return false
	}
}

export function clearSignInExpired(): void {
	try {
		sessionStorage.removeItem(SS_KEY)
	} catch {
		// Nothing was stored either.
	}
}

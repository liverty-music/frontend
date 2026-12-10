/**
 * Persistence adapter for the sign-up or sign-in this tab is away at hosted
 * login for, so the sign-in callback can say what failed (OpenSpec
 * `global/analytics`, "Failed sign-ins and sign-ups are recorded"). A failed
 * callback has no user, so nothing else tells it what was started.
 *
 * sessionStorage, not localStorage: the return from hosted login lands in the
 * same tab.
 */

const KEY = 'analytics:auth-attempt'

/** A sign-up or sign-in that left for hosted login. */
export interface AuthAttempt {
	readonly kind: 'sign_up' | 'sign_in'
	readonly source: string
}

export function saveAuthAttempt(attempt: AuthAttempt): void {
	try {
		sessionStorage.setItem(KEY, JSON.stringify(attempt))
	} catch {
		// Private mode or blocked storage: a failure is reported as unknown.
	}
}

/** The attempt, removed so a later callback cannot claim it; else null. */
export function takeAuthAttempt(): AuthAttempt | null {
	try {
		const raw = sessionStorage.getItem(KEY)
		sessionStorage.removeItem(KEY)
		if (raw === null) return null
		const { kind, source } = JSON.parse(raw) as Partial<AuthAttempt>
		if (
			(kind !== 'sign_up' && kind !== 'sign_in') ||
			typeof source !== 'string'
		) {
			return null
		}
		return { kind, source }
	} catch {
		return null
	}
}

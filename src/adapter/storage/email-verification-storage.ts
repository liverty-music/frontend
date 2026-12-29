/**
 * The email verification sheet as it was when the fan left Settings to sign in
 * again for another address: the address they typed, and why the sign-in did
 * not allow sending it, if it did not. Settings opens the sheet again with it.
 *
 * sessionStorage: the round trip happens in the same tab, and the address must
 * not outlive it. The value carries an expiry so one left by an abandoned
 * sign-in cannot open the sheet on a later visit.
 */

const SS_KEY = 'emailVerification.resume'

/** A stored sheet older than this is ignored. */
export const EMAIL_VERIFICATION_RESUME_TTL_MS = 10 * 60 * 1000

/** Why the sign-in for another address did not allow sending. */
export type EmailVerificationSignInFailure = 'otherAccount' | 'failed'

export interface EmailVerificationResume {
	/** The typed address, ready to send. */
	readonly email: string
	readonly failure?: EmailVerificationSignInFailure
}

export function saveEmailVerificationResume(
	resume: EmailVerificationResume,
): void {
	try {
		sessionStorage.setItem(
			SS_KEY,
			JSON.stringify({
				...resume,
				exp: Date.now() + EMAIL_VERIFICATION_RESUME_TTL_MS,
			}),
		)
	} catch {
		// Storage unavailable: the fan opens the sheet again by hand.
	}
}

/** The stored sheet; null when none is stored, it is malformed or has expired. */
export function loadEmailVerificationResume(): EmailVerificationResume | null {
	try {
		const raw = sessionStorage.getItem(SS_KEY)
		if (!raw) return null
		const { email, failure, exp } = JSON.parse(raw) as Partial<
			Record<keyof EmailVerificationResume | 'exp', unknown>
		>
		if (typeof email !== 'string') return null
		if (typeof exp !== 'number' || Date.now() > exp) return null
		return {
			email,
			...(failure === 'otherAccount' || failure === 'failed'
				? { failure }
				: {}),
		}
	} catch {
		return null
	}
}

export function clearEmailVerificationResume(): void {
	try {
		sessionStorage.removeItem(SS_KEY)
	} catch {
		// Storage unavailable: nothing was stored either.
	}
}

/**
 * The confirmation of an email address the fan has in progress: the address the
 * code was emailed to, and when it was asked for. The code itself is only in
 * the email.
 *
 * @source proto/liverty_music/entity/v1/email_verification.proto — EmailVerification
 */
export interface EmailVerification {
	readonly email: string
	readonly createTime: Date
}

/** Digits of the code of an EmailVerification. */
export const EMAIL_CODE_LENGTH = 6

/**
 * The digits of what a fan typed or pasted, at most a code long: spaces and
 * other separators go, and full-width digits become half-width ones.
 */
export function emailCodeOf(input: string): string {
	return input.normalize('NFKC').replace(/\D/g, '').slice(0, EMAIL_CODE_LENGTH)
}

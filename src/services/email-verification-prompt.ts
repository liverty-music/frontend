import { DI, IEventAggregator, observable, resolve } from 'aurelia'

import {
	clearEmailVerificationResume,
	type EmailVerificationSignInFailure,
	loadEmailVerificationResume,
} from '../adapter/storage/email-verification-storage'
import type { EmailVerificationSource } from './analytics-events'
import { IAuthService } from './auth-service'
import { SignedOut } from './events/signed-out'

export type { EmailVerificationSource } from './analytics-events'

/** How the sheet ended: the address was verified, or it was closed. */
export type EmailVerificationOutcome = 'verified' | 'closed'

/** One opening of the email verification sheet. */
export interface EmailVerificationRequest {
	readonly source: EmailVerificationSource
	/**
	 * Set when the fan is back from the sign-in the address step asked for: the
	 * sheet opens in that step with the typed address.
	 */
	readonly resume?: {
		readonly email: string
		readonly failure?: EmailVerificationSignInFailure
	}
}

export const IEmailVerificationPrompt =
	DI.createInterface<IEmailVerificationPrompt>(
		'IEmailVerificationPrompt',
		(x) => x.singleton(EmailVerificationPrompt),
	)

export interface IEmailVerificationPrompt extends EmailVerificationPrompt {}

/**
 * Asks for the email verification sheet. Any screen opens it here, and the app
 * shell hosts the one sheet (OpenSpec
 * `components/infrastructure/fan/web/global/email-verification-sheet`).
 */
export class EmailVerificationPrompt {
	private readonly auth = resolve(IAuthService)

	/** The opening the sheet shows now, or null while it is closed. */
	@observable public request: EmailVerificationRequest | null = null

	private settle: ((outcome: EmailVerificationOutcome) => void) | null = null

	public constructor() {
		resolve(IEventAggregator).subscribe(SignedOut, () => {
			clearEmailVerificationResume()
			this.finish('closed')
		})
	}

	/** Open the sheet; settles once it is verified or closed. */
	public open(
		source: EmailVerificationSource,
		resume?: EmailVerificationRequest['resume'],
	): Promise<EmailVerificationOutcome> {
		// A second opening ends the first one: there is one sheet.
		this.finish('closed')
		return new Promise((settle) => {
			this.settle = settle
			this.request = resume ? { source, resume } : { source }
		})
	}

	/**
	 * Open the sheet again over `path` when the fan left it there to sign in
	 * again. The app shell calls this after each navigation.
	 */
	public async resume(path: string): Promise<void> {
		const stored = loadEmailVerificationResume()
		if (stored?.path !== path) return
		clearEmailVerificationResume()
		await this.auth.ready
		if (!this.auth.isAuthenticated) return
		await this.open(stored.source, {
			email: stored.email,
			...(stored.failure ? { failure: stored.failure } : {}),
		})
	}

	/** The sheet ended. */
	public finish(outcome: EmailVerificationOutcome): void {
		const settle = this.settle
		this.settle = null
		this.request = null
		settle?.(outcome)
	}
}

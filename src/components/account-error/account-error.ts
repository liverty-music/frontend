import { I18N } from '@aurelia/i18n'
import { bindable, computed, ILogger, resolve } from 'aurelia'

import { SUPPORT_EMAIL_ADDRESS } from '../../constants/support'
import {
	type AccountCause,
	accountCause,
	type FailureCause,
} from '../../failure/failure-cause'
import { IAuthService } from '../../services/auth-service'
import { IUserStore } from '../../services/user-store'
import { normalizeToSupportedLanguage } from '../../util/change-locale'

/**
 * The page error of a screen that needs the signed-in fan's User when it could
 * not be loaded (OpenSpec `components/infrastructure/fan/web/global/
 * error-messages` "A User that cannot be loaded is told where it is needed").
 * Trying again loads the User, and the screen reads its own content when
 * `UserStore.loadFailure` is gone. An account that cannot be used offers sign-out and the support
 * address instead, since trying again cannot help.
 */
export class AccountError {
	@bindable public part = false

	private readonly auth = resolve(IAuthService)
	private readonly userStore = resolve(IUserStore)
	private readonly i18n = resolve(I18N)
	private readonly logger = resolve(ILogger).scopeTo('AccountError')

	public readonly supportEmail = SUPPORT_EMAIL_ADDRESS
	/** In two parts, so a narrow card breaks the line at the @ only. */
	public readonly supportName = SUPPORT_EMAIL_ADDRESS.split('@')[0]
	public readonly supportDomain = SUPPORT_EMAIL_ADDRESS.split('@')[1]

	@computed('userStore.loadFailure')
	public get unusable(): AccountCause | null {
		const failure = this.userStore.loadFailure
		return failure ? accountCause(failure.kind) : null
	}

	@computed('userStore.loadFailure')
	public get cause(): FailureCause | AccountCause {
		return this.unusable ?? this.userStore.loadFailure?.cause ?? 'service'
	}

	public encoded(subject: string): string {
		return encodeURIComponent(subject)
	}

	public async retry(): Promise<void> {
		try {
			await this.userStore.ensureLoaded(
				normalizeToSupportedLanguage(this.i18n.getLocale()),
			)
		} catch (err) {
			// This stays: the store keeps why the load failed.
			this.logger.warn('Loading the account failed again', { error: err })
		}
	}

	public async signOut(): Promise<void> {
		try {
			await this.auth.signOut()
		} catch (err) {
			this.logger.error('Sign out failed', { error: err })
		}
	}
}

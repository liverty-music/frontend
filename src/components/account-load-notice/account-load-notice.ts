import { I18N } from '@aurelia/i18n'
import { computed, ILogger, resolve } from 'aurelia'

import { SUPPORT_EMAIL_ADDRESS } from '../../constants/support'
import { IAuthService } from '../../services/auth-service'
import { IUserStore } from '../../services/user-store'
import { normalizeToSupportedLanguage } from '../../util/change-locale'

/**
 * Tells a signed-in fan that their User could not be loaded, on every screen,
 * and how to go on. Without it the app looks as if they followed nobody.
 * Nothing on it comes from a request: it has to show when the server cannot be
 * reached.
 */
export class AccountLoadNotice {
	private readonly auth = resolve(IAuthService)
	private readonly userStore = resolve(IUserStore)
	private readonly i18n = resolve(I18N)
	private readonly logger = resolve(ILogger).scopeTo('AccountLoadNotice')

	public readonly supportEmail = SUPPORT_EMAIL_ADDRESS

	@computed('userStore.loadFailure', 'auth.isAuthenticated')
	public get shown(): boolean {
		return this.userStore.loadFailure !== null && this.auth.isAuthenticated
	}

	/** Trying again cannot help: this account cannot be created. */
	@computed('userStore.loadFailure')
	public get unusable(): boolean {
		const kind = this.userStore.loadFailure?.kind
		return kind === 'already_exists' || kind === 'failed_precondition'
	}

	public async retry(): Promise<void> {
		try {
			await this.userStore.ensureLoaded(
				normalizeToSupportedLanguage(this.i18n.getLocale()),
			)
		} catch (err) {
			// The notice stays: the store keeps why this load failed.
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

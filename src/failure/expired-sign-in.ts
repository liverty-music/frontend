import { I18N } from '@aurelia/i18n'
import { DI, IEventAggregator, ILogger, resolve } from 'aurelia'

import { SignedOut } from '../../shared/services/events/signed-out'
import { Snack } from '../../shared/ui/snack-bar/snack'
import { currentInAppLocation } from '../../shared/utils/return-to'
import {
	clearSignInExpired,
	isSignInExpired,
	markSignInExpired,
} from '../adapter/storage/expired-sign-in-storage'
import { IAuthService } from '../services/auth-service'
import { currentLanguage } from '../util/change-locale'
import { IFailureSnack } from './failure-snack'

export interface IExpiredSignIn extends ExpiredSignIn {}
export const IExpiredSignIn = DI.createInterface<IExpiredSignIn>(
	'IExpiredSignIn',
	(x) => x.singleton(ExpiredSignIn),
)

/**
 * Tells a fan whose session the app ended because it could not be renewed
 * (OpenSpec `components/infrastructure/fan/web/global/error-messages` "An
 * expired sign-in is told"). The snack comes back on each start of the app in
 * this tab until the fan acts on it, because the app ends such a session and
 * opens Welcome in a new document.
 */
export class ExpiredSignIn {
	private readonly auth = resolve(IAuthService)
	private readonly ea = resolve(IEventAggregator)
	private readonly i18n = resolve(I18N)
	private readonly failureSnack = resolve(IFailureSnack)
	private readonly logger = resolve(ILogger).scopeTo('ExpiredSignIn')

	/** The app is shown, so an expiry from here on is told at once. */
	private watching = false
	/** The snack is shown or waiting. */
	private told = false

	public constructor() {
		this.ea.subscribe(SignedOut, ({ reason }) => {
			if (reason !== 'rejected' && reason !== 'forced') return
			markSignInExpired()
			if (this.watching) this.tell()
		})
	}

	/** Tells an expiry of the last document or of this start. */
	public async watch(): Promise<void> {
		// A start at the callback ends a sign-in: the fan has acted already.
		if (window.location.pathname.startsWith('/auth/')) clearSignInExpired()
		await this.auth.ready
		this.watching = true
		if (this.auth.isAuthenticated) clearSignInExpired()
		if (isSignInExpired()) this.tell()
	}

	/**
	 * Once: the end of a session can be reported twice, as rejected and then as
	 * forced, and a second snack would count the first one as dismissed.
	 */
	private tell(): void {
		if (this.told) return
		this.told = true
		this.ea.publish(
			new Snack(this.i18n.tr('failure.signInExpired.title'), 'error', {
				detail: this.i18n.tr('failure.signInExpired.body'),
				duration: Infinity,
				action: {
					label: this.i18n.tr('failure.signInExpired.action'),
					callback: () => void this.signIn(),
				},
				onDismiss: () => {
					this.told = false
					clearSignInExpired()
				},
			}),
		)
	}

	private async signIn(): Promise<void> {
		try {
			// The address the forced end remembered comes before this one.
			await this.auth.signIn({
				returnTo: currentInAppLocation(),
				uiLocales: currentLanguage(this.i18n),
			})
		} catch (err) {
			this.logger.error('Failed to start the sign-in', { error: err })
			this.failureSnack.show('welcome.error.login', err)
		}
	}
}

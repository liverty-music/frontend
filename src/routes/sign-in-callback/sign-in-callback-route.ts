import { I18N } from '@aurelia/i18n'
import type { NavigationInstruction, Params, RouteNode } from '@aurelia/router'
import { ILogger, resolve } from 'aurelia'

import { takeAuthAttempt } from '../../adapter/storage/auth-attempt-storage'
import { type FailureCause, failureCause } from '../../failure/failure-cause'
import {
	Events,
	IAnalyticsService,
} from '../../lib/analytics/analytics-service'
import type { AuthStartSource } from '../../services/analytics-events'
import {
	IAuthService,
	resolveAuthReturnTo,
	resolveAuthTrackEventId,
} from '../../services/auth-service'
import { IOnboardingService } from '../../services/onboarding-service'
import { ITicketJourneyStore } from '../../services/ticket-journey-store'
import { IUserStore } from '../../services/user-store'
import { normalizeToSupportedLanguage } from '../../util/change-locale'
import { authFailureKind } from './auth-failure-kind'

/**
 * OIDC callback handler that processes the authorization code exchange
 * and redirects to the appropriate destination.
 *
 * Uses canLoad() to return a NavigationInstruction, which the Aurelia Router
 * handles internally within the transition pipeline. This avoids calling
 * router.load() from attached(), which can hang because attached() fires
 * during the _swap phase when _isNavigating is still true.
 */
export class SignInCallbackRoute {
	/**
	 * Completing sign-in failed and the fan has no session. The page shows
	 * fixed catalog copy; the error itself goes only to the console log.
	 */
	public failed = false
	public cause: FailureCause = 'service'

	private readonly authService = resolve(IAuthService)
	private readonly userStore = resolve(IUserStore)
	private readonly onboarding = resolve(IOnboardingService)
	private readonly i18n = resolve(I18N)
	private readonly logger = resolve(ILogger).scopeTo('SignInCallbackRoute')
	private readonly analytics = resolve(IAnalyticsService)
	private readonly journeyStore = resolve(ITicketJourneyStore)

	public async canLoad(
		_params: Params,
		_next: RouteNode,
	): Promise<boolean | NavigationInstruction> {
		this.logger.info('Processing OIDC callback...')
		const attempt = takeAuthAttempt()
		try {
			const user = await this.authService.handleCallback()
			this.logger.info('handleCallback success!')

			this.userStore.clearGuestViewState()
			// Signing in ends onboarding, whether or not the User loads now.
			this.onboarding.finish()

			// Get the caller's User, or create it with the guest home and the
			// language the visitor was using. What follows a sign-in hangs on
			// that first load (`followAccountLoad`), so when it fails here the
			// app opens with the notice and does it once a load succeeds.
			await this.userStore.ensureLoaded(
				normalizeToSupportedLanguage(this.i18n.getLocale()),
			)

			const trackEventId = resolveAuthTrackEventId(user)

			// A guest who pressed the ticket sale notification button on a
			// concert's detail sheet asked to track it: now that the account
			// exists and its guest merge started, save Tracking as the fan's own
			// choice before returning to that sheet. An existing account may
			// already hold a journey for the event (Paid, say), which is kept. A
			// failed save leaves the button unpressed there, with no message.
			if (trackEventId) {
				try {
					await this.journeyStore.load()
					if (this.journeyStore.statusFor(trackEventId) === undefined) {
						await this.journeyStore.setStatus(trackEventId, 'tracking')
					}
				} catch (err) {
					this.logger.warn('Failed to track the event asked for at sign-up', {
						error: err,
						eventId: trackEventId,
					})
				}
			}

			// After an involuntary re-auth, return to where the user was;
			// otherwise to where the sign-up started (carried in the OIDC state).
			// takeReturnTo() runs first so its single-shot entry is always consumed.
			return (
				this.authService.takeReturnTo() ??
				resolveAuthReturnTo(user) ??
				'/timetable'
			)
		} catch (err) {
			this.logger.error('Auth callback error:', err)

			if (this.authService.isAuthenticated) {
				this.logger.warn(
					'User is already authenticated. Redirecting despite callback error...',
				)
				// A repeated callback: the sign-in it belongs to has happened.
				this.onboarding.finish()
				return this.authService.takeReturnTo() ?? '/timetable'
			}

			// Hard failure: discard any stored return-to so it can't be replayed by
			// a later, unrelated successful sign-in.
			this.authService.takeReturnTo()
			// Let the component render the fixed failure copy.
			this.cause = failureCause(err)
			this.failed = true
			this.analytics.capture(Events.AuthFailed, {
				flow: attempt?.kind ?? 'unknown',
				source: (attempt?.source as AuthStartSource | undefined) ?? 'unknown',
				failure_kind: authFailureKind(err),
			})
			return true
		}
	}
}

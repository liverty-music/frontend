import type { NavigationInstruction, Params, RouteNode } from '@aurelia/router'
import { ILogger, resolve } from 'aurelia'

import {
	IAuthService,
	resolveAuthReturnTo,
} from '../../shared/services/auth-service'
import {
	clearSessionFlag,
	readSessionFlag,
	setSessionFlag,
} from '../hooks/org-enforcement'
import { IConsoleLanguage } from '../i18n/console-language'
import { instructionOf, paths } from '../model/concert-model'

/**
 * sessionStorage flag recording that we already restarted sign-in once from the
 * callback to recover a cross-context state miss (see `canLoad`). It bounds the
 * self-heal to a single attempt so a genuinely broken state store cannot loop
 * the member between the console and Zitadel forever. Tab-scoped.
 */
export const CALLBACK_RETRY_FLAG = 'organizer.callbackRetry'

/**
 * oidc-client-ts throws this message from `signinCallback` when the callback URL
 * carries a `state` whose entry is absent from storage — i.e. the originating
 * `signinRedirect` ran in a DIFFERENT browsing context (a duplicate invitation
 * link, a second tab, an earlier attempt in another profile), so this context's
 * localStorage never held that state. This specific failure is self-healable by
 * restarting sign-in here; other callback errors are not.
 */
function isRecoverableStateMiss(err: unknown): boolean {
	return (
		err instanceof Error &&
		/no matching state found in storage/i.test(err.message)
	)
}

/**
 * Organizer OIDC callback handler. Completes the authorization-code exchange and
 * routes to the address the member opened, else to the landing (`/`), which
 * opens the Home of the member's Organizer. It does NOT enforce the intended
 * org or the owner role itself — the route guard (`OrganizerAuthHook`) does
 * that when routing onwards, which also covers
 * the path where a pre-existing session is admitted without a callback. The
 * callback keeps only the cross-context state-miss self-heal.
 *
 * Uses `canLoad` to return a NavigationInstruction so the redirect happens
 * inside the router transition pipeline (the same pattern the admin/consumer
 * entries use to avoid a hang when routing from `attached()`).
 */
export class AuthCallbackRoute {
	/**
	 * Completing sign-in failed for good. The page shows fixed catalog copy;
	 * the error itself goes only to the console log.
	 */
	public failed = false
	public readonly landingHref = paths.landing

	private readonly authService = resolve(IAuthService)
	private readonly language = resolve(IConsoleLanguage)
	private readonly logger = resolve(ILogger).scopeTo(
		'OrganizerAuthCallbackRoute',
	)

	public async canLoad(
		_params: Params,
		_next: RouteNode,
	): Promise<boolean | NavigationInstruction> {
		this.logger.info('Processing organizer OIDC callback...')
		try {
			const user = await this.authService.handleCallback()
			this.logger.info('Organizer auth callback succeeded')
			// Clear the one-shot self-heal marker; the guard enforces org + role.
			clearSessionFlag(CALLBACK_RETRY_FLAG)
			// Return the member to where they were: after an involuntary
			// re-auth (sessionStorage), or to the address they opened before
			// signing in (OIDC state); otherwise the landing, which opens the
			// Organizer's Home. The guard re-checks org + role.
			// Every return value is a path; the router needs it as an instruction
			// (the root path `/` is not one, liverty-music/frontend#752).
			return instructionOf(
				this.authService.takeReturnTo() ??
					(user ? resolveAuthReturnTo(user) : undefined) ??
					paths.landing,
			)
		} catch (err) {
			this.logger.error('Organizer auth callback error:', err)

			// If a prior callback already established the session, route to the
			// landing (the guard re-checks the intended org and the owner role).
			if (this.authService.isAuthenticated) {
				clearSessionFlag(CALLBACK_RETRY_FLAG)
				// After an involuntary re-auth, return the member to where they were.
				return instructionOf(this.authService.takeReturnTo() ?? paths.landing)
			}

			// Self-heal a cross-context "No matching state" dead-end: restart the
			// OIDC flow ONCE from this context so `signinRedirect` writes a fresh
			// state here. The member typically still holds a Zitadel session
			// (they just authenticated), so this round-trips back without another
			// credential prompt and lands a callback whose state IS in this
			// context's storage. Bounded to one attempt via the sessionStorage flag.
			if (
				isRecoverableStateMiss(err) &&
				!readSessionFlag(CALLBACK_RETRY_FLAG)
			) {
				setSessionFlag(CALLBACK_RETRY_FLAG)
				this.logger.info(
					'Callback state missing in this context; restarting sign-in once',
				)
				await this.authService.signIn({ uiLocales: this.language.current })
				return false
			}

			// Hard failure: discard any stored return-to so it can't be replayed by
			// a later, unrelated successful sign-in.
			this.authService.takeReturnTo()
			this.failed = true
			return true
		}
	}
}

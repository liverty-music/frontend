import { I18N } from '@aurelia/i18n'
import { type IContainer, IEventAggregator, ILogger } from 'aurelia'

import { ILocalStorage } from '../adapter/storage/local-storage'
import { StorageKeys } from '../constants/storage-keys'
import { Events, IAnalyticsService } from '../lib/analytics/analytics-service'
import {
	isSupportedLanguage,
	normalizeToSupportedLanguage,
	SUPPORTED_LANGUAGES,
} from '../util/change-locale'
import { IAuthService } from './auth-service'
import { AccountLoadFailed } from './events/account-load-failed'
import { GuestMigrationRequested } from './events/guest-migration-requested'
import { UserLoaded } from './events/user-loaded'
import { IOnboardingService } from './onboarding-service'
import { IPushService } from './push-service'
import { IUserStore } from './user-store'

/**
 * What follows the first load of the User in a session: identify the fan for
 * analytics, merge the guest's follows, apply the account's language, end
 * onboarding (a load after a sign-in only) and bring the browser's push
 * subscription back. Also reports a
 * load that failed. Registered before the session is restored, so the first
 * load cannot come earlier.
 */
export function followAccountLoad(container: IContainer): void {
	const ea = container.get(IEventAggregator)
	const logger = container.get(ILogger).scopeTo('AccountFirstLoad')

	ea.subscribe(UserLoaded, (event) => {
		container.get(IAnalyticsService).identify(event.userId)
		ea.publish(new GuestMigrationRequested(event.userId))
		// Onboarding ends at a sign-in, not at every start with a session.
		if (container.get(IAuthService).signedInThisLoad) {
			container.get(IOnboardingService).finish()
		}
		// Not waited for: it needs the service worker, which the first screen
		// must not wait for.
		void container.get(IPushService).resolvePushState(true)
		event.waitUntil(applyAccountLanguage(container, logger))
	})

	ea.subscribe(AccountLoadFailed, (event) => {
		container.get(IAnalyticsService).capture(Events.AccountLoadFailed, {
			error_kind: event.kind,
			during: event.during,
		})
	})
}

/**
 * The account's language is the source of truth once it is loaded. It is saved
 * on this device too, so the first screen after a sign-out opens in it.
 */
async function applyAccountLanguage(
	container: IContainer,
	logger: { warn(message: string, ...detail: unknown[]): void },
): Promise<void> {
	const preferred = container.get(IUserStore).current?.preferredLanguage
	if (!preferred) return
	// An unsupported value would leave the screen without any text.
	if (!isSupportedLanguage(preferred)) {
		logger.warn(
			'Ignoring unsupported preferred_language from backend; leaving i18n locale unchanged',
			{ lang: preferred, supported: SUPPORTED_LANGUAGES },
		)
		return
	}
	const i18n = container.get(I18N)
	try {
		if (preferred !== normalizeToSupportedLanguage(i18n.getLocale())) {
			await i18n.setLocale(preferred)
		}
		container.get(ILocalStorage).setItem(StorageKeys.language, preferred)
	} catch (err) {
		logger.warn('Failed to apply preferred language to i18n', {
			error: err,
			lang: preferred,
		})
	}
}

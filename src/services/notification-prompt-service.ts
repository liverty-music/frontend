import { I18N } from '@aurelia/i18n'
import { DI, IEventAggregator, ILogger, resolve } from 'aurelia'

import { Snack } from '../../shared/ui/snack-bar/snack'
import { IFailureSnack } from '../failure/failure-snack'
import type { PermissionRequestSource } from './analytics-events'
import { INotificationManager } from './notification-manager'
import { IPushService, SessionEndedError } from './push-service'
import { IPwaInstallService } from './pwa-install-service'

export const INotificationPromptService =
	DI.createInterface<INotificationPromptService>(
		'INotificationPromptService',
		(x) => x.singleton(NotificationPromptService),
	)

export interface INotificationPromptService extends NotificationPromptService {}

/**
 * How the browser prompt opened by `accept()` ended. `ended` means that the
 * fan's session ended meanwhile: nothing was registered, and there is nothing
 * to tell the guest who uses the app now.
 */
export type NotificationPromptOutcome =
	NotificationPermission | 'failed' | 'ended'

/**
 * What push means for this browser now:
 * - `on`: notifications are allowed and the backend has this browser's push
 *   subscription. The browser's subscription alone is not enough: it stays
 *   after a failed registration, and no notification can reach it.
 * - `offerable`: the browser can receive push, and notifications are
 *   undecided, or allowed while this browser is not registered (the offer
 *   then registers it without a browser prompt).
 * - `install`: the browser cannot receive push until the app is on the home
 *   screen (iOS and iPadOS in Safari) and the fan is offered installing; the
 *   place of the offer says 「ホーム画面に追加」 and opens the 開演準備 guide.
 * - `settings`: notifications are blocked, or the browser cannot receive push
 *   otherwise; the place of the offer links to Settings instead.
 * - `unknown`: the backend could not be asked whether it has this browser's
 *   subscription and has never said; nothing is offered.
 */
export type PushState = 'on' | 'offerable' | 'install' | 'settings' | 'unknown'

/**
 * The app's own offer to turn on push notifications, shown before the
 * browser's permission prompt. The browser prompt is opened only from a press
 * on an offer (or the Settings toggle), so it always follows a user gesture.
 *
 * The offers include the hype snack on My Artists and the push line of the
 * event detail sheet. They have no limit: they read `pushState()` each time
 * they show and call `accept()` from their action. Whether the fan is signed in is the
 * caller's to check; a guest never sees an offer.
 */
export class NotificationPromptService {
	private readonly logger = resolve(ILogger).scopeTo(
		'NotificationPromptService',
	)
	private readonly notificationManager = resolve(INotificationManager)
	private readonly pushService = resolve(IPushService)
	private readonly pwaInstall = resolve(IPwaInstallService)
	private readonly ea = resolve(IEventAggregator)
	private readonly failureSnack = resolve(IFailureSnack)
	private readonly i18n = resolve(I18N)

	/**
	 * Whether this browser can receive push. iOS and iPadOS expose the
	 * Notification API only to an app opened from the home screen.
	 */
	public get canReceivePush(): boolean {
		return (
			'Notification' in globalThis &&
			'PushManager' in globalThis &&
			'serviceWorker' in navigator
		)
	}

	/** This browser can receive push and notifications are allowed. */
	public get isAllowed(): boolean {
		return (
			this.canReceivePush && this.notificationManager.permission === 'granted'
		)
	}

	/** This browser can receive push and the fan has blocked notifications. */
	public get isBlocked(): boolean {
		return (
			this.canReceivePush && this.notificationManager.permission === 'denied'
		)
	}

	/** The backend last said it does not have this browser's subscription. */
	public get isKnownUnregistered(): boolean {
		return this.pushService.registered === false
	}

	/** What push means for this browser now; see {@link PushState}. */
	public async pushState(): Promise<PushState> {
		if (!this.canReceivePush) {
			return this.pwaInstall.isIos && this.pwaInstall.isOfferedInstalling
				? 'install'
				: 'settings'
		}
		const permission = this.notificationManager.permission
		if (permission === 'denied') return 'settings'
		if (permission === 'default') return 'offerable'
		let endpoint: string
		try {
			const subscription = await this.pushService.getBrowserSubscription()
			if (!subscription) return 'offerable'
			endpoint = subscription.endpoint
		} catch (err) {
			// No service worker within its timeout: nothing is registered here.
			this.logger.warn('Could not read the push subscription', err)
			return 'offerable'
		}
		try {
			const registered = await this.pushService.existsOnBackend(endpoint)
			return registered ? 'on' : 'offerable'
		} catch (err) {
			this.logger.warn('Could not confirm the push registration', err)
			const known = this.pushService.knownRegistration(endpoint)
			if (known === null) return 'unknown'
			return known ? 'on' : 'offerable'
		}
	}

	/** Open the 開演準備 guide from the place of a push offer (`install`). */
	public startInstall(): Promise<void> {
		return this.pwaInstall.startInstall('push_offer')
	}

	/**
	 * Ask the browser for notification permission, at once, and register push
	 * when allowed. MUST be called from the press handler so the browser
	 * prompt follows the user's gesture; when notifications are already
	 * allowed, no prompt opens and this browser is registered. Reports the
	 * outcome with a snack; a prompt closed without an answer shows nothing,
	 * and neither does a session that ended meanwhile.
	 * A caller that states a block or a failure itself passes `inline`.
	 * `source` names the offer in the report of the fan's answer, which
	 * `NotificationManager` sends.
	 */
	public async accept(opts: {
		source: PermissionRequestSource
		inline?: boolean
	}): Promise<NotificationPromptOutcome> {
		try {
			await this.pushService.create(opts.source)
		} catch (err) {
			if (err instanceof SessionEndedError) {
				this.logger.info('The session ended while push was registered')
				return 'ended'
			}
			this.logger.error('Failed to register push notifications', err)
			if (!opts.inline) {
				this.failureSnack.show('notificationPrompt.failed', err)
			}
			return 'failed'
		}
		const permission = this.notificationManager.permission
		if (permission === 'granted') {
			this.ea.publish(new Snack(this.i18n.tr('notificationPrompt.allowed')))
		} else if (permission === 'denied') {
			if (!opts.inline) {
				this.failureSnack.show('notificationPrompt.blocked')
			}
		}
		return permission
	}
}

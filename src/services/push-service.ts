import { Code, ConnectError } from '@connectrpc/connect'
import { DI, IEventAggregator, ILogger, resolve } from 'aurelia'

import { IPushSubscriptionRpcClient } from '../adapter/rpc/client/push-subscription-client'
import {
	loadPushTurnedOff,
	savePushTurnedOff,
} from '../adapter/storage/push-turned-off-storage'
import { IAppConfig } from '../config/app-config'
import type { PermissionRequestSource } from './analytics-events'
import { SignedOut } from './events/signed-out'
import { INotificationManager } from './notification-manager'

export const IPushService = DI.createInterface<IPushService>(
	'IPushService',
	(x) => x.singleton(PushServiceClient),
)

export interface IPushService extends PushServiceClient {}

/**
 * Describes the current browser's subscription state as resolved from the
 * browser's `PushManager`. `null` means the browser has no active push
 * subscription object, in which case the user cannot have an enabled toggle
 * regardless of what the backend stores.
 */
export type BrowserPushSubscription = {
	endpoint: string
	p256dh: string
	auth: string
}

/**
 * Resolved push state after a recovery pass:
 * - `enabled`: the browser has a subscription registered with the backend.
 * - `off`: the browser has no subscription and the app does not make one: no
 *   User is loaded, or the fan turned notifications off.
 * - `needs-permission`: notification permission is not granted; the UI must
 *   surface a re-enable affordance rather than silently staying OFF.
 * - `error`: subscribe/register failed; the toggle must reflect OFF (never a
 *   success state) and the failure is surfaced, not swallowed.
 */
export type PushRecoveryState = 'enabled' | 'off' | 'needs-permission' | 'error'

/**
 * The fan's session ended while push was being registered for it. Nothing was
 * registered, and there is nothing to tell whoever uses the app now.
 */
export class SessionEndedError extends Error {
	public override readonly name = 'SessionEndedError'
	public constructor(options?: ErrorOptions) {
		super(
			'The session ended before the push subscription was registered',
			options,
		)
	}
}

export class PushServiceClient {
	private static readonly SW_READY_TIMEOUT_MS = 10_000

	private readonly logger = resolve(ILogger).scopeTo('PushService')
	private readonly rpcClient = resolve(IPushSubscriptionRpcClient)
	private readonly notificationManager = resolve(INotificationManager)

	// VAPID public key sourced from runtime AppConfig (see IAppConfig)
	private readonly vapidPublicKey = resolve(IAppConfig).vapidPublicKey

	// Guards the auto re-subscribe path against overlapping runs (e.g. an
	// app-open recovery racing a settings-load recovery). The real "run once per
	// loss" gate is the state check itself: after a successful re-subscribe
	// `getSubscription()` is non-null, so resolvePushState no longer takes the
	// subscribe branch.
	private resubscribing = false

	/** How many sessions have ended since the app started. */
	private ended = 0

	constructor() {
		resolve(IEventAggregator).subscribe(SignedOut, (event) => {
			this.ended++
			this.answers.clear()
			this.registered = null
			// The tab that ended the session ends the subscription.
			if (event.reason === 'elsewhere') return
			// Only a sign-out still holds a token the backend accepts.
			event.waitUntil(this.end(event.reason === 'signed_out'))
		})
	}

	/**
	 * End this browser's push subscription with the session: nothing of that
	 * account is delivered here afterwards, and the next one starts with
	 * notifications not turned off. Never throws.
	 */
	public async end(deleteOnBackend: boolean): Promise<void> {
		savePushTurnedOff(false)
		try {
			// Not `ready`, which waits for a service worker that may never come.
			const registration = await navigator.serviceWorker?.getRegistration()
			const subscription = await registration?.pushManager.getSubscription()
			if (!subscription) return
			await Promise.all([
				deleteOnBackend
					? this.deleteOnBackend(subscription.endpoint)
					: undefined,
				subscription.unsubscribe().catch((err: unknown) => {
					this.logger.error('Failed to end the push subscription', err)
				}),
			])
		} catch (err) {
			this.logger.error('Failed to end the push subscription', err)
		}
	}

	/** Remove the backend's record of the endpoint; logged when it fails. */
	private async deleteOnBackend(endpoint: string): Promise<void> {
		try {
			await this.rpcClient.delete(endpoint)
			this.deny(endpoint)
		} catch (err) {
			// The push service reports the browser gone at the next send, and
			// the record goes then.
			this.logger.warn('Failed to remove push subscription from backend', {
				error: err,
			})
		}
	}

	/**
	 * Whether the backend has this browser's subscription, as it last said to any
	 * registration, check or removal; null before the first answer.
	 */
	public registered: boolean | null = null
	/** What the backend last said about each endpoint. */
	private readonly answers = new Map<string, boolean>()

	private async getRegistration(): Promise<ServiceWorkerRegistration> {
		const timeout = new Promise<never>((_, reject) =>
			setTimeout(
				() => reject(new Error('Service Worker ready timed out')),
				PushServiceClient.SW_READY_TIMEOUT_MS,
			),
		)
		return Promise.race([navigator.serviceWorker.ready, timeout])
	}

	/**
	 * Returns the browser's current push subscription material, or `null`
	 * when the browser has no active subscription. The endpoint here
	 * uniquely identifies this browser session and is used as the key for
	 * all subsequent Get/Delete backend calls.
	 */
	public async getBrowserSubscription(): Promise<BrowserPushSubscription | null> {
		const registration = await this.getRegistration()
		const sub = await registration.pushManager.getSubscription()
		if (!sub) return null
		const json = sub.toJSON()
		return {
			endpoint: json.endpoint ?? '',
			p256dh: json.keys?.p256dh ?? '',
			auth: json.keys?.auth ?? '',
		}
	}

	/**
	 * Requests notification permission (if needed), subscribes via
	 * `PushManager`, and registers the resulting subscription with the
	 * backend via the `Create` RPC.
	 *
	 * Returns the endpoint on success, or `null` when the user denied the
	 * permission prompt or VAPID is missing. Throws a `SessionEndedError` when the
	 * session ended meanwhile, and the error of a registration that failed.
	 * `source` names where the request
	 * started, for the permission answer's report; `null` for a re-subscribe
	 * the app starts itself.
	 */
	public async create(
		source: PermissionRequestSource | null,
	): Promise<string | null> {
		if (!this.vapidPublicKey) {
			this.logger.warn(
				'VITE_VAPID_PUBLIC_KEY is not set, cannot subscribe to push',
			)
			return null
		}

		const ended = this.ended
		const checkSession = (): void => {
			if (ended !== this.ended) throw new SessionEndedError()
		}
		let subscription: PushSubscription | null = null
		try {
			const permission =
				await this.notificationManager.requestPermission(source)
			checkSession()
			if (permission !== 'granted') {
				this.logger.info('Notification permission not granted', { permission })
				return null
			}

			const registration = await this.getRegistration()
			subscription = await registration.pushManager.getSubscription()
			checkSession()
			if (!subscription) {
				this.logger.info('Creating new push subscription')
				subscription = await registration.pushManager.subscribe({
					userVisibleOnly: true,
					applicationServerKey: this.vapidPublicKey,
				})
				checkSession()
			}

			// The fan asked for notifications, so they are no longer turned off, even
			// if the backend cannot be told now: the next start then registers them.
			if (source !== null) savePushTurnedOff(false)

			const json = subscription.toJSON()
			const endpoint = json.endpoint ?? ''
			this.logger.info('Sending push subscription to backend', { endpoint })
			try {
				await this.rpcClient.create({
					endpoint,
					p256dh: json.keys?.p256dh ?? '',
					auth: json.keys?.auth ?? '',
				})
			} catch (err) {
				if (ended !== this.ended) throw err
				// Registering the confirmed endpoint again takes nothing back.
				if (!this.answers.get(endpoint)) this.deny(endpoint)
				this.logger.error(
					'Failed to register push subscription with backend',
					err,
				)
				throw err
			}
			checkSession()
			this.confirm(endpoint)
			this.logger.info('Push subscription registered successfully')
			return endpoint
		} catch (err) {
			if (ended === this.ended) throw err
			// The session ended while this ran: nothing may reach this browser, and
			// whatever failed after that is not the next person's to hear of.
			await subscription?.unsubscribe().catch((failure: unknown) => {
				this.logger.error('Failed to end the push subscription', failure)
			})
			throw err instanceof SessionEndedError
				? err
				: new SessionEndedError({ cause: err })
		}
	}

	/**
	 * Checks whether the backend has the current browser's subscription on file
	 * for the signed-in caller. Returns `false` when the backend answers
	 * `NOT_FOUND`. Any other error is rethrown.
	 */
	public async existsOnBackend(endpoint: string): Promise<boolean> {
		try {
			await this.rpcClient.get(endpoint)
			this.confirm(endpoint)
			return true
		} catch (err) {
			if (err instanceof ConnectError && err.code === Code.NotFound) {
				this.deny(endpoint)
				return false
			}
			throw err
		}
	}

	/**
	 * Registers the supplied browser subscription material with the backend
	 * without re-requesting notification permission. Used by the settings
	 * self-heal flow where the browser already has a subscription but the
	 * backend does not.
	 */
	public async createFrom(sub: BrowserPushSubscription): Promise<void> {
		await this.rpcClient.create(sub)
		this.confirm(sub.endpoint)
	}

	/** What the backend last said about this endpoint; null for nothing. */
	public knownRegistration(endpoint: string): boolean | null {
		return this.answers.get(endpoint) ?? null
	}

	private confirm(endpoint: string): void {
		this.answers.set(endpoint, true)
		this.registered = true
	}

	private deny(endpoint: string): void {
		this.answers.set(endpoint, false)
		this.registered = false
	}

	/**
	 * Reconciles the browser's push subscription with the backend without any
	 * user interaction, covering both divergence directions:
	 *
	 * - Browser HAS a subscription the backend is missing → re-register it via
	 *   `Create` (the existing self-heal).
	 * - Browser has NO subscription but permission is granted → auto re-subscribe
	 *   with the VAPID key and register it, so a permission-granted user is never
	 *   left silently unsubscribed (the exact gap behind the 2026-08 outage).
	 *
	 * When permission is NOT granted, returns `needs-permission` so the caller can
	 * surface a re-enable affordance instead of silently staying OFF. Any
	 * subscribe/register failure returns `error` (logged, never swallowed) so the
	 * UI reflects OFF rather than a false success.
	 *
	 * The auto re-subscribe is gated on the state check (`getSubscription()` null
	 * AND permission granted) so it runs once per actual loss, not on every
	 * navigation.
	 *
	 * `accountLoaded` is true for a signed-in fan whose User is loaded. Only then
	 * is the backend asked whether it still has the browser's subscription, and
	 * only then is a browser without one subscribed, unless the fan turned
	 * notifications off.
	 */
	public async resolvePushState(
		accountLoaded: boolean,
	): Promise<PushRecoveryState> {
		if (this.notificationManager.permission !== 'granted') {
			return 'needs-permission'
		}

		const ended = this.ended
		try {
			const browserSub = await this.getBrowserSubscription()
			// The session ended during the wait for the service worker: a browser
			// subscribed or registered now would be the ended session's.
			if (ended !== this.ended) return 'off'

			if (browserSub) {
				// Browser has a subscription. Ensure the backend has the row too.
				if (accountLoaded && !loadPushTurnedOff()) {
					const exists = await this.existsOnBackend(browserSub.endpoint)
					if (!exists) {
						this.logger.info(
							'Push subscription exists on browser but not on backend; self-healing via Create',
						)
						await this.createFrom(browserSub)
					}
				}
				return 'enabled'
			}

			if (!accountLoaded || loadPushTurnedOff()) return 'off'

			// Permission granted but the browser has no subscription (410 cleanup,
			// PWA reinstall, site-data clear). Auto re-subscribe once per loss.
			if (this.resubscribing) return 'enabled'
			this.resubscribing = true
			try {
				this.logger.info(
					'Permission granted but no browser subscription; auto re-subscribing',
				)
				// Permission is already granted: no request is shown.
				const endpoint = await this.create(null)
				return endpoint ? 'enabled' : 'error'
			} finally {
				this.resubscribing = false
			}
		} catch (err) {
			if (ended !== this.ended) {
				this.logger.warn('The session ended while push was resolved', err)
				return 'off'
			}
			this.logger.error('Failed to resolve push state', err)
			return 'error'
		}
	}

	/**
	 * Turn notifications off on this browser: remember it, remove the browser's
	 * push subscription, and delete the caller's subscription for its endpoint
	 * on the backend. The browser's end goes ahead when the backend cannot be
	 * reached. Only this browser is affected.
	 */
	public async delete(): Promise<void> {
		savePushTurnedOff(true)
		const registration = await this.getRegistration()
		const subscription = await registration.pushManager.getSubscription()

		if (!subscription) {
			this.logger.info('No browser subscription to delete')
			return
		}

		await this.deleteOnBackend(subscription.toJSON().endpoint ?? '')
		await subscription.unsubscribe()
		this.logger.info('Browser push subscription removed')
	}
}

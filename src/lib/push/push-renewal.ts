/**
 * Service-Worker push-subscription renewal.
 *
 * The browser can rotate or expire a push subscription at any time and signals
 * it with a `pushsubscriptionchange` event — which can fire with NO client open.
 * Left unhandled, the old endpoint keeps 410-ing on the backend and delivery
 * silently ends (the 2026-08 outage). This module renews the browser
 * subscription with the configured VAPID key so a valid endpoint always exists.
 *
 * Re-registration with the backend `PushSubscriptionService.Create` RPC needs
 * the user's JWT, which lives in `localStorage` and is therefore UNREACHABLE
 * from a Service Worker. So the SW cannot call Create itself. Instead it renews
 * the browser subscription and notifies any open window client to run the
 * main-thread recovery (which owns the auth token and calls Create); the
 * app-open recovery path reconciles the fully-closed case on next launch.
 *
 * Everything here is best-effort and MUST NOT throw out of the event: a failure
 * (permission revoked, offline) simply retries on the next event or app open.
 */

import { newestKeptConfig } from '../offline/offline-fallback'

/**
 * Message type posted to window clients when the SW has renewed the browser
 * subscription, asking the client to re-register it with the backend.
 */
export const PUSH_SUBSCRIPTION_CHANGED_MESSAGE = 'push.subscriptionChanged'

/**
 * Cache Storage bucket in which releases up to v1.215.x kept their own copy of
 * `/config.json` for the renewal and never refreshed it. Nothing reads it.
 */
const ABANDONED_CONFIG_CACHE = 'runtime-config'
const CONFIG_URL = '/config.json'

/**
 * Upper bound on reading `/config.json` from the network, body included, so a
 * `pushsubscriptionchange` handler cannot hang on a stalled read. After it, the
 * key comes from the kept copy; without one, renewal is skipped (retried on a
 * later event or app open).
 */
const VAPID_CONFIG_FETCH_TIMEOUT_MS = 5_000

/** Outcome of a renewal attempt, for logging/tests. */
export type PushRenewalResult = 'renewed' | 'skipped' | 'failed'

/** Minimal client surface the renewal needs — matches `ServiceWorkerGlobalScope.clients`. */
export interface ClientNotifier {
	matchAll(options?: {
		type?: 'window' | 'worker' | 'sharedworker' | 'all'
		includeUncontrolled?: boolean
	}): Promise<ReadonlyArray<{ postMessage(message: unknown): void }>>
}

export interface ReadVapidDeps {
	/** Cache Storage, injectable for tests. Defaults to the global `caches`. */
	cacheStorage?: CacheStorage
	/** Fetch implementation, injectable for tests. Defaults to the global `fetch`. */
	fetchImpl?: typeof fetch
}

/**
 * Reads `vapidPublicKey` from same-origin `/config.json`: from the network, and
 * from the newest copy the worker keeps for the app (`config-offline`) only when
 * the network gives no key in time. The network comes first because the renewal
 * can run long after the app was last open, when that copy may hold a key that
 * has been replaced since. The renewal keeps no copy of its own.
 *
 * Returns `null` (never throws) when the key cannot be obtained, so the caller
 * can skip renewal and retry later.
 */
export async function readVapidPublicKey(
	deps: ReadVapidDeps = {},
): Promise<string | null> {
	const fetchImpl = deps.fetchImpl ?? globalThis.fetch
	return (
		(await vapidKeyOf(() =>
			fetchImpl(CONFIG_URL, {
				cache: 'no-store',
				signal: AbortSignal.timeout(VAPID_CONFIG_FETCH_TIMEOUT_MS),
			}),
		)) ?? (await vapidKeyOf(() => newestKeptConfig(deps.cacheStorage)))
	)
}

/** The key in the configuration `read` answers; `null` when it gives none. */
async function vapidKeyOf(
	read: () => Promise<Response | undefined>,
): Promise<string | null> {
	try {
		const response = await read()
		if (!response?.ok) return null
		const config = (await response.json()) as { vapidPublicKey?: unknown }
		const key = config.vapidPublicKey
		return typeof key === 'string' && key.length > 0 ? key : null
	} catch {
		return null
	}
}

/** Deletes the copy earlier releases left on the device. */
export async function deleteAbandonedConfigCache(
	cacheStorage: CacheStorage = caches,
): Promise<void> {
	await cacheStorage.delete(ABANDONED_CONFIG_CACHE)
}

export interface RenewDeps {
	registration: ServiceWorkerRegistration
	vapidKey: string
	clients: ClientNotifier
}

/**
 * Renews the browser push subscription with the VAPID key and notifies open
 * clients to re-register it. Reuses an already-present subscription rather than
 * churning a new endpoint. Best-effort: returns `'failed'` instead of throwing
 * when a new subscription cannot be obtained (permission revoked / offline), so
 * the `pushsubscriptionchange` event never rejects and the stale endpoint is not
 * left registered as active.
 */
export async function renewPushSubscription(
	deps: RenewDeps,
): Promise<PushRenewalResult> {
	const { registration, vapidKey, clients } = deps
	try {
		let subscription = await registration.pushManager.getSubscription()
		if (!subscription) {
			subscription = await registration.pushManager.subscribe({
				userVisibleOnly: true,
				applicationServerKey: vapidKey,
			})
		}
		if (!subscription) return 'failed'

		// The SW can renew the browser subscription but cannot call the
		// authenticated Create RPC (no access to the JWT). Ask any open client to
		// re-register via the main-thread recovery path; the app-open path covers
		// the closed-app case. Never let a client notify failure crash the event.
		try {
			const windowClients = await clients.matchAll({
				type: 'window',
				includeUncontrolled: true,
			})
			for (const client of windowClients) {
				client.postMessage({ type: PUSH_SUBSCRIPTION_CHANGED_MESSAGE })
			}
		} catch {
			// Ignore — the app-open recovery still reconciles.
		}

		return 'renewed'
	} catch {
		return 'failed'
	}
}

export interface HandlePushSubscriptionChangeDeps extends ReadVapidDeps {
	registration: ServiceWorkerRegistration
	clients: ClientNotifier
}

/**
 * Orchestrates a `pushsubscriptionchange`: resolve the VAPID key, then
 * renew. Returns `'skipped'` when no key is available (renewal retries on a
 * later event). Never throws.
 */
export async function handlePushSubscriptionChange(
	deps: HandlePushSubscriptionChangeDeps,
): Promise<PushRenewalResult> {
	const vapidKey = await readVapidPublicKey(deps)
	if (!vapidKey) return 'skipped'
	return renewPushSubscription({
		registration: deps.registration,
		vapidKey,
		clients: deps.clients,
	})
}

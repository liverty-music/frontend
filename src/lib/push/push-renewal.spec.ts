import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
	type ClientNotifier,
	deleteAbandonedConfigCache,
	handlePushSubscriptionChange,
	PUSH_SUBSCRIPTION_CHANGED_MESSAGE,
	readVapidPublicKey,
	renewPushSubscription,
} from './push-renewal'

const VAPID = 'BNg-test-key'

const SPEC = 'components/infrastructure/fan/web/global/service-worker'

/** A `/config.json` answer naming `vapidPublicKey`. */
function config(vapidPublicKey?: string): Response {
	return new Response(JSON.stringify({ vapidPublicKey }))
}

/** Cache Storage holding these copies, by bucket and address. */
function fakeCacheStorage(
	kept: Record<string, Record<string, Response>> = {},
): CacheStorage {
	return {
		open: async (name: string) => ({
			match: async (url: string) => kept[name]?.[url]?.clone(),
			keys: async () => Object.keys(kept[name] ?? {}).map((url) => ({ url })),
		}),
		delete: async (name: string) => delete kept[name],
	} as unknown as CacheStorage
}

/** The app's copies: of an earlier build, then of the build last started. */
function keptByTheApp(earlier: string, last: string): CacheStorage {
	return fakeCacheStorage({
		'config-offline': {
			'https://liverty-music.app/config.json?build=1': config(earlier),
			'https://liverty-music.app/config.json?build=2': config(last),
		},
	})
}

const offline = async (): Promise<Response> => {
	throw new TypeError('Failed to fetch')
}

function fakeClients(
	clients: Array<{ postMessage: ReturnType<typeof vi.fn> }>,
): ClientNotifier {
	// Cast through unknown: Vitest 4's `vi.fn()` return type
	// (`Mock<Procedure | Constructable>`) no longer structurally matches the
	// `postMessage(message: unknown): void` member of ClientNotifier.
	return {
		matchAll: vi.fn(async () => clients),
	} as unknown as ClientNotifier
}

describe('readVapidPublicKey', () => {
	it('reads the network within a time limit, not the kept copy', async () => {
		const fetchImpl = vi.fn(async () => config('key-b'))

		await expect(
			readVapidPublicKey({
				cacheStorage: keptByTheApp('key-a', 'key-a'),
				fetchImpl,
			}),
		).resolves.toBe('key-b')
		expect(fetchImpl).toHaveBeenCalledWith('/config.json', {
			cache: 'no-store',
			signal: expect.any(AbortSignal),
		})
	})

	it.each([
		['cannot be reached', offline],
		[
			'does not answer in time',
			async () => {
				// What `AbortSignal.timeout` makes the fetch reject with.
				throw new DOMException('The operation timed out.', 'TimeoutError')
			},
		],
		['answers an error', async () => new Response('', { status: 503 })],
	])(
		'uses the newest copy the app keeps when the server %s',
		async (_case, fetchImpl) => {
			await expect(
				readVapidPublicKey({
					cacheStorage: keptByTheApp('key-a', 'key-b'),
					fetchImpl,
				}),
			).resolves.toBe('key-b')
		},
	)

	it('returns null (never throws) with neither a network nor a copy', async () => {
		await expect(
			readVapidPublicKey({
				cacheStorage: fakeCacheStorage(),
				fetchImpl: offline,
			}),
		).resolves.toBeNull()
	})

	it('returns null when the config has no vapidPublicKey', async () => {
		await expect(
			readVapidPublicKey({
				cacheStorage: fakeCacheStorage(),
				fetchImpl: async () => config(),
			}),
		).resolves.toBeNull()
	})
})

describe('deleteAbandonedConfigCache', () => {
	it("deletes the renewal's old bucket and keeps the app's", async () => {
		const kept = {
			'runtime-config': { '/config.json': config('key-a') },
			'config-offline': { '/config.json?build=1': config('key-b') },
		}

		await deleteAbandonedConfigCache(fakeCacheStorage(kept))

		expect(Object.keys(kept)).toEqual(['config-offline'])
	})
})

describe('renewPushSubscription', () => {
	let subscribe: ReturnType<typeof vi.fn>
	let getSubscription: ReturnType<typeof vi.fn>

	beforeEach(() => {
		subscribe = vi.fn(async () => ({ endpoint: 'https://push/new' }))
		getSubscription = vi.fn(async () => null)
	})

	function registration(): ServiceWorkerRegistration {
		return {
			pushManager: { getSubscription, subscribe },
		} as unknown as ServiceWorkerRegistration
	}

	// @spec components/infrastructure/fan/web/global/service-worker "The subscription is replaced"
	it('subscribes with the VAPID key and notifies open clients on renewal', async () => {
		const client = { postMessage: vi.fn() }
		const clients = fakeClients([client])

		const result = await renewPushSubscription({
			registration: registration(),
			vapidKey: VAPID,
			clients,
		})

		expect(result).toBe('renewed')
		expect(subscribe).toHaveBeenCalledWith({
			userVisibleOnly: true,
			applicationServerKey: VAPID,
		})
		expect(client.postMessage).toHaveBeenCalledWith({
			type: PUSH_SUBSCRIPTION_CHANGED_MESSAGE,
		})
	})

	it('reuses an already-present subscription without re-subscribing', async () => {
		getSubscription = vi.fn(async () => ({ endpoint: 'https://push/existing' }))
		const clients = fakeClients([])

		const result = await renewPushSubscription({
			registration: registration(),
			vapidKey: VAPID,
			clients,
		})

		expect(result).toBe('renewed')
		expect(subscribe).not.toHaveBeenCalled()
	})

	// @spec components/infrastructure/fan/web/global/service-worker "Renewal cannot obtain a new subscription"
	it('is non-fatal when a new subscription cannot be obtained', async () => {
		subscribe = vi.fn(async () => {
			throw new DOMException('permission revoked', 'NotAllowedError')
		})
		const clients = fakeClients([])

		// Must resolve (not reject) so the event never crashes.
		await expect(
			renewPushSubscription({
				registration: registration(),
				vapidKey: VAPID,
				clients,
			}),
		).resolves.toBe('failed')
	})
})

describe('handlePushSubscriptionChange', () => {
	function setUp() {
		const subscribe = vi.fn(async () => ({ endpoint: 'https://push/new' }))
		const client = { postMessage: vi.fn() }
		return {
			subscribe,
			client,
			deps: {
				registration: {
					pushManager: { getSubscription: vi.fn(async () => null), subscribe },
				} as unknown as ServiceWorkerRegistration,
				clients: fakeClients([client]),
			},
		}
	}

	it(`skips renewal when no VAPID key is available @spec ${SPEC} "A stalled VAPID fetch does not hang renewal"`, async () => {
		const { deps, subscribe } = setUp()

		await expect(
			handlePushSubscriptionChange({
				...deps,
				cacheStorage: fakeCacheStorage(),
				fetchImpl: async () => {
					throw new DOMException('The operation timed out.', 'TimeoutError')
				},
			}),
		).resolves.toBe('skipped')
		expect(subscribe).not.toHaveBeenCalled()
	})

	it(`subscribes with the key the server answers now, not with a kept one @spec ${SPEC} "Browser rotates the subscription"`, async () => {
		const { deps, subscribe, client } = setUp()

		await expect(
			handlePushSubscriptionChange({
				...deps,
				// Key A is in the copy the app keeps and in the bucket earlier
				// releases filled once and never refreshed.
				cacheStorage: fakeCacheStorage({
					'config-offline': {
						'https://liverty-music.app/config.json?build=1': config('key-a'),
					},
					'runtime-config': { '/config.json': config('key-a') },
				}),
				fetchImpl: async () => config('key-b'),
			}),
		).resolves.toBe('renewed')

		expect(subscribe).toHaveBeenCalledWith({
			userVisibleOnly: true,
			applicationServerKey: 'key-b',
		})
		expect(client.postMessage).toHaveBeenCalled()
	})
})

import { Code, ConnectError } from '@connectrpc/connect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// ── Mocks ────────────────────────────────────────────────────────────────────

const mockLogger = {
	scopeTo: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }),
}

const mockRpc = {
	create: vi.fn(async () => ({})),
	get: vi.fn(async () => ({})),
	delete: vi.fn(async () => undefined),
}

const mockNotificationManager: {
	permission: NotificationPermission
	requestPermission: ReturnType<typeof vi.fn>
} = {
	permission: 'granted',
	requestPermission: vi.fn(async () => mockNotificationManager.permission),
}

/** The service's `SignedOut` subscription. */
let onSignedOut: (event: SignedOut) => void

const mockAppConfig = { vapidPublicKey: 'BNg-test-key' }

vi.mock('aurelia', async (importOriginal) => {
	const actual = await importOriginal<typeof import('aurelia')>()
	return {
		...actual,
		ILogger: { friendlyName: 'ILogger' },
		IEventAggregator: { friendlyName: 'IEventAggregator' },
		resolve: (token: { friendlyName?: string }) => {
			switch (token?.friendlyName) {
				case 'ILogger':
					return mockLogger
				case 'IEventAggregator':
					return {
						subscribe: (_type: unknown, handler: (e: SignedOut) => void) => {
							onSignedOut = handler
						},
					}
				case 'IPushSubscriptionRpcClient':
					return mockRpc
				case 'INotificationManager':
					return mockNotificationManager
				case 'IAppConfig':
					return mockAppConfig
				default:
					return undefined
			}
		},
	}
})

vi.mock('../adapter/rpc/client/push-subscription-client', () => ({
	IPushSubscriptionRpcClient: { friendlyName: 'IPushSubscriptionRpcClient' },
}))
vi.mock('../config/app-config', () => ({
	IAppConfig: { friendlyName: 'IAppConfig' },
}))
vi.mock('./notification-manager', () => ({
	INotificationManager: { friendlyName: 'INotificationManager' },
}))

import { type SessionEndReason, SignedOut } from './events/signed-out'
import { PushServiceClient } from './push-service'

// ── Service Worker registration stub ─────────────────────────────────────────

const pushManager = {
	getSubscription: vi.fn(),
	subscribe: vi.fn(),
}

function browserSub(endpoint: string) {
	return {
		toJSON: () => ({ endpoint, keys: { p256dh: 'p', auth: 'a' } }),
		unsubscribe: vi.fn(async () => true),
	}
}

function notFound(): ConnectError {
	return new ConnectError('missing', Code.NotFound)
}

beforeEach(() => {
	vi.clearAllMocks()
	const stored = new Map<string, string>()
	vi.stubGlobal('localStorage', {
		getItem: (k: string) => stored.get(k) ?? null,
		setItem: (k: string, v: string) => stored.set(k, v),
		removeItem: (k: string) => stored.delete(k),
	})
	mockNotificationManager.permission = 'granted'
	pushManager.getSubscription.mockResolvedValue(null)
	pushManager.subscribe.mockResolvedValue(browserSub('https://push/new'))
	vi.stubGlobal('navigator', {
		serviceWorker: {
			ready: Promise.resolve({ pushManager }),
			getRegistration: async () => ({ pushManager }),
		},
	})
})

describe('PushServiceClient.resolvePushState (recovery matrix)', () => {
	// @spec components/infrastructure/fan/web/global/app-shell "Permission not granted"
	it('permission not granted → needs-permission, no RPC calls', async () => {
		mockNotificationManager.permission = 'default'
		const svc = new PushServiceClient()

		await expect(svc.resolvePushState(true)).resolves.toBe('needs-permission')
		expect(mockRpc.get).not.toHaveBeenCalled()
		expect(mockRpc.create).not.toHaveBeenCalled()
	})

	it('granted + browser sub already registered on backend → enabled, no re-register', async () => {
		pushManager.getSubscription.mockResolvedValue(browserSub('https://push/x'))
		mockRpc.get.mockResolvedValue({ subscription: {} })
		const svc = new PushServiceClient()

		await expect(svc.resolvePushState(true)).resolves.toBe('enabled')
		expect(mockRpc.create).not.toHaveBeenCalled()
	})

	// @spec components/infrastructure/fan/web/global/app-shell "Server lost the subscription"
	it('granted + browser sub missing on backend → self-heal via Create → enabled', async () => {
		pushManager.getSubscription.mockResolvedValue(browserSub('https://push/x'))
		mockRpc.get.mockRejectedValue(notFound())
		const svc = new PushServiceClient()

		await expect(svc.resolvePushState(true)).resolves.toBe('enabled')
		// The subscription is looked up by its endpoint alone: no user id.
		expect(mockRpc.get).toHaveBeenCalledWith('https://push/x')
		expect(mockRpc.create).toHaveBeenCalledTimes(1)
	})

	it('does not ask the backend before the account is loaded', async () => {
		pushManager.getSubscription.mockResolvedValue(browserSub('https://push/x'))
		const svc = new PushServiceClient()

		await expect(svc.resolvePushState(false)).resolves.toBe('enabled')
		expect(mockRpc.get).not.toHaveBeenCalled()
		expect(mockRpc.create).not.toHaveBeenCalled()
	})

	it('asks for permission with the source of the request', async () => {
		// @spec components/infrastructure/fan/web/global/notification-prompt "Fan denies"
		mockNotificationManager.permission = 'denied'
		const svc = new PushServiceClient()

		await expect(svc.create('notification_prompt')).resolves.toBeNull()

		// NotificationManager reports the answer with this source.
		expect(mockNotificationManager.requestPermission).toHaveBeenCalledWith(
			'notification_prompt',
		)
		expect(mockRpc.create).not.toHaveBeenCalled()
	})

	it('granted + no browser sub → auto re-subscribe and register → enabled', async () => {
		pushManager.getSubscription.mockResolvedValue(null)
		const svc = new PushServiceClient()

		await expect(svc.resolvePushState(true)).resolves.toBe('enabled')
		expect(pushManager.subscribe).toHaveBeenCalledWith({
			userVisibleOnly: true,
			applicationServerKey: 'BNg-test-key',
		})
		expect(mockRpc.create).toHaveBeenCalledTimes(1)
		// No permission prompt path beyond the granted-check.
		expect(mockNotificationManager.requestPermission).toHaveBeenCalledTimes(1)
	})

	it('subscribe() throws during auto re-subscribe → error (OFF, surfaced)', async () => {
		pushManager.getSubscription.mockResolvedValue(null)
		pushManager.subscribe.mockRejectedValue(
			new DOMException('denied', 'NotAllowedError'),
		)
		const svc = new PushServiceClient()

		await expect(svc.resolvePushState(true)).resolves.toBe('error')
	})

	it('Create RPC failure during self-heal → error (never a false enabled)', async () => {
		pushManager.getSubscription.mockResolvedValue(browserSub('https://push/x'))
		mockRpc.get.mockRejectedValue(notFound())
		mockRpc.create.mockRejectedValue(new Error('backend down'))
		const svc = new PushServiceClient()

		await expect(svc.resolvePushState(true)).resolves.toBe('error')
	})
})

describe('PushServiceClient.delete', () => {
	// @spec components/infrastructure/fan/web/route/settings "Toggling notifications OFF (this browser only)"
	it('deletes this browser endpoint only, then unsubscribes the browser', async () => {
		const sub = browserSub('https://push/this-browser')
		pushManager.getSubscription.mockResolvedValue(sub)
		const svc = new PushServiceClient()

		await svc.delete()

		// Only this endpoint is named; the backend takes the user from the token.
		expect(mockRpc.delete).toHaveBeenCalledWith('https://push/this-browser')
		expect(sub.unsubscribe).toHaveBeenCalledTimes(1)
	})
})

describe('PushServiceClient.registered', () => {
	it('follows what the backend last said, by whatever path', async () => {
		const svc = new PushServiceClient()
		pushManager.getSubscription.mockResolvedValue(browserSub('e'))
		// The mocks keep what an earlier test made them answer.
		mockRpc.create.mockResolvedValue({})
		mockRpc.get.mockResolvedValue({})
		expect(svc.registered).toBeNull()

		mockRpc.create.mockRejectedValueOnce(new Error('rpc'))
		await expect(svc.create('settings')).rejects.toThrow('rpc')
		expect(svc.registered).toBe(false)

		await svc.create('settings')
		expect(svc.registered).toBe(true)

		// A failed second registration takes nothing back from the backend.
		mockRpc.create.mockRejectedValueOnce(new Error('offline'))
		await expect(svc.create('settings')).rejects.toThrow('offline')
		expect(svc.registered).toBe(true)

		// A new subscription the backend never got is not registered.
		pushManager.getSubscription.mockResolvedValue(browserSub('f'))
		mockRpc.create.mockRejectedValueOnce(new Error('offline'))
		await expect(svc.create('settings')).rejects.toThrow('offline')
		expect(svc.registered).toBe(false)
		pushManager.getSubscription.mockResolvedValue(browserSub('e'))
		await svc.create('settings')

		expect(svc.knownRegistration('e')).toBe(true)
		expect(svc.knownRegistration('other')).toBeNull()

		await svc.delete()
		expect(svc.registered).toBe(false)
		expect(svc.knownRegistration('e')).toBe(false)

		await svc.createFrom({ endpoint: 'e', p256dh: 'p', auth: 'a' })
		expect(svc.registered).toBe(true)

		mockRpc.get.mockRejectedValueOnce(notFound())
		await svc.existsOnBackend('e')
		expect(svc.registered).toBe(false)

		// An unanswered question says nothing.
		await svc.existsOnBackend('e')
		mockRpc.get.mockRejectedValueOnce(new Error('offline'))
		await expect(svc.existsOnBackend('e')).rejects.toThrow('offline')
		expect(svc.registered).toBe(true)

		// A denial speaks of its own endpoint only.
		mockRpc.get.mockRejectedValueOnce(notFound())
		await svc.existsOnBackend('e')
		expect(svc.knownRegistration('e')).toBe(false)
		expect(svc.knownRegistration('other')).toBeNull()
	})
})

const APP_SHELL = 'components/infrastructure/fan/web/global/app-shell'
const SETTINGS = 'components/infrastructure/fan/web/route/settings'

/** End the session as `AuthService` does, and wait for the push to end. */
async function endSession(reason: SessionEndReason): Promise<void> {
	const event = new SignedOut(reason)
	onSignedOut(event)
	await event.settled()
}

/** A browser that holds a subscription until it is unsubscribed. */
function subscribedBrowser(endpoint = 'https://push/x') {
	const sub = { endpoint, ...browserSub(endpoint) }
	pushManager.getSubscription.mockResolvedValue(sub)
	sub.unsubscribe.mockImplementation(async () => {
		pushManager.getSubscription.mockResolvedValue(null)
		return true
	})
	return sub
}

const unreachable = () => new ConnectError('down', Code.Unavailable)

describe('PushServiceClient at the end of a session', () => {
	it(`@spec ${APP_SHELL} "Sign-out"`, async () => {
		const sub = subscribedBrowser()
		new PushServiceClient()

		await endSession('signed_out')

		// Removed on the server, and the browser can receive nothing more.
		expect(mockRpc.delete).toHaveBeenCalledExactlyOnceWith('https://push/x')
		expect(sub.unsubscribe).toHaveBeenCalledOnce()
		expect(mockNotificationManager.requestPermission).not.toHaveBeenCalled()
	})

	it(`@spec ${APP_SHELL} "Server unreachable at sign-out"`, async () => {
		const sub = subscribedBrowser()
		mockRpc.delete.mockRejectedValueOnce(unreachable())
		new PushServiceClient()

		await endSession('signed_out')

		expect(sub.unsubscribe).toHaveBeenCalledOnce()
	})

	it(`@spec ${APP_SHELL} "Session rejected at the start"`, async () => {
		const sub = subscribedBrowser()
		new PushServiceClient()

		await endSession('rejected')

		// No token the server would accept: the browser's part alone.
		expect(mockRpc.delete).not.toHaveBeenCalled()
		expect(sub.unsubscribe).toHaveBeenCalledOnce()
	})

	it('subscribes nothing when the session ends while the service worker starts', async () => {
		let started!: () => void
		const ready = new Promise((done) => {
			started = () => done({ pushManager })
		})
		vi.stubGlobal('navigator', {
			serviceWorker: { ready, getRegistration: async () => undefined },
		})
		const svc = new PushServiceClient()

		const state = svc.resolvePushState(true)
		await endSession('signed_out')
		started()

		await expect(state).resolves.toBe('off')
		expect(pushManager.subscribe).not.toHaveBeenCalled()
		expect(mockRpc.create).not.toHaveBeenCalled()
	})

	it.each([
		['accepts', undefined],
		['refuses', unreachable()],
	])(
		'ends a subscription made while the session ended, and fails, when the server %s it',
		async (_, refusal) => {
			const made = browserSub('https://push/new')
			const svc = new PushServiceClient()
			pushManager.subscribe.mockResolvedValueOnce(made)
			mockRpc.create.mockImplementationOnce(async () => {
				pushManager.getSubscription.mockResolvedValue(null)
				await endSession('signed_out')
				if (refusal) throw refusal
				return {}
			})

			// Not null, which says that the fan allowed nothing.
			await expect(svc.create('settings')).rejects.toSatisfy(
				(err: Error) =>
					err.name === 'SessionEndedError' && err.cause === refusal,
			)

			expect(made.unsubscribe).toHaveBeenCalledOnce()
		},
	)

	it('subscribes nothing when the fan signs out while the browser asks them', async () => {
		const svc = new PushServiceClient()
		mockNotificationManager.requestPermission.mockImplementationOnce(
			async () => {
				await endSession('signed_out')
				return 'granted'
			},
		)

		await expect(svc.create('settings')).rejects.toMatchObject({
			name: 'SessionEndedError',
		})

		expect(pushManager.subscribe).not.toHaveBeenCalled()
		expect(mockRpc.create).not.toHaveBeenCalled()
	})

	it('reports the end of the session, not a block answered after it', async () => {
		const svc = new PushServiceClient()
		mockNotificationManager.requestPermission.mockImplementationOnce(
			async () => {
				await endSession('signed_out')
				return 'denied'
			},
		)

		await expect(svc.create('settings')).rejects.toMatchObject({
			name: 'SessionEndedError',
		})
	})

	it('reports the end of the session when the browser cannot end the subscription', async () => {
		const made = browserSub('https://push/new')
		made.unsubscribe.mockRejectedValueOnce(new Error('no push service'))
		const svc = new PushServiceClient()
		pushManager.subscribe.mockResolvedValueOnce(made)
		mockRpc.create.mockImplementationOnce(async () => {
			pushManager.getSubscription.mockResolvedValue(null)
			await endSession('signed_out')
			return {}
		})

		await expect(svc.create('settings')).rejects.toMatchObject({
			name: 'SessionEndedError',
		})

		expect(made.unsubscribe).toHaveBeenCalledOnce()
	})

	it('reports the end of the session when subscribing fails after it', async () => {
		const svc = new PushServiceClient()
		const failure = new DOMException('no push service', 'AbortError')
		pushManager.subscribe.mockImplementationOnce(async () => {
			await endSession('signed_out')
			throw failure
		})

		await expect(svc.create('settings')).rejects.toMatchObject({
			name: 'SessionEndedError',
			cause: failure,
		})
		expect(mockRpc.create).not.toHaveBeenCalled()
	})

	it('leaves the subscription to the tab that ended the session', async () => {
		const sub = subscribedBrowser()
		new PushServiceClient()

		await endSession('elsewhere')

		expect(sub.unsubscribe).not.toHaveBeenCalled()
	})

	it(`@spec ${APP_SHELL} "Same fan signs in again"`, async () => {
		subscribedBrowser()
		const svc = new PushServiceClient()
		await endSession('signed_out')

		await expect(svc.resolvePushState(true)).resolves.toBe('enabled')

		expect(pushManager.subscribe).toHaveBeenCalledOnce()
		expect(mockRpc.create).toHaveBeenCalledOnce()
		// Subscribed without a question.
		expect(mockNotificationManager.requestPermission).toHaveBeenCalledWith(null)
	})

	it(`@spec ${APP_SHELL} "Guest with the permission"`, async () => {
		const svc = new PushServiceClient()

		await expect(svc.resolvePushState(false)).resolves.toBe('off')

		expect(pushManager.subscribe).not.toHaveBeenCalled()
		expect(mockRpc.create).not.toHaveBeenCalled()
	})
})

describe('PushServiceClient with notifications turned off', () => {
	it(`@spec ${SETTINGS} "Turning OFF while the server cannot be reached"`, async () => {
		const sub = subscribedBrowser()
		mockRpc.delete.mockRejectedValueOnce(unreachable())
		const svc = new PushServiceClient()

		await svc.delete()

		expect(sub.unsubscribe).toHaveBeenCalledOnce()
		// Remembered, and the next look at the state shows off.
		await expect(svc.resolvePushState(true)).resolves.toBe('off')
		expect(pushManager.subscribe).not.toHaveBeenCalled()
	})

	it(`@spec ${SETTINGS} "Another fan signs in"`, async () => {
		subscribedBrowser()
		const svc = new PushServiceClient()
		await svc.delete()
		await endSession('signed_out')

		await expect(svc.resolvePushState(true)).resolves.toBe('enabled')

		expect(pushManager.subscribe).toHaveBeenCalledOnce()
	})

	it(`@spec ${SETTINGS} "Turned on again"`, async () => {
		subscribedBrowser()
		const svc = new PushServiceClient()
		await svc.delete()
		await svc.create('settings')
		pushManager.subscribe.mockClear()
		// The browser loses its subscription later.
		pushManager.getSubscription.mockResolvedValue(null)

		await expect(svc.resolvePushState(true)).resolves.toBe('enabled')

		expect(pushManager.subscribe).toHaveBeenCalledOnce()
	})

	it('turned on while the server cannot be reached, is registered at the next start', async () => {
		subscribedBrowser()
		const svc = new PushServiceClient()
		await svc.delete()
		// `delete` unsubscribed the browser; turning on subscribes it again.
		subscribedBrowser()
		mockRpc.create.mockRejectedValueOnce(new Error('unavailable'))
		await expect(svc.create('settings')).rejects.toThrow()
		mockRpc.create.mockClear()
		mockRpc.get.mockRejectedValue(new ConnectError('not found', Code.NotFound))

		await svc.resolvePushState(true)

		expect(mockRpc.create).toHaveBeenCalledOnce()
	})
})

import type { Page } from './test'

/**
 * A browser with the notification permission and a push service whose
 * subscription outlives a reload, as the real one does. Playwright's dev
 * server registers no service worker, so both are stand-ins.
 */

export const PUSH_ENDPOINT = 'https://push.example.com/e2e-endpoint'
/** Where the stand-in keeps whether the browser is subscribed. */
const SUBSCRIBED_KEY = '__e2e_push'

export async function mockPushBrowser(
	page: Page,
	opts: { subscribed?: boolean } = {},
): Promise<void> {
	await page.context().addInitScript(
		({ endpoint, key, subscribed }) => {
			if (subscribed && !localStorage.getItem('__e2e_push_seeded')) {
				localStorage.setItem(key, '1')
			}
			localStorage.setItem('__e2e_push_seeded', '1')
			Object.defineProperty(Notification, 'permission', {
				configurable: true,
				get: () => 'granted',
			})
			Notification.requestPermission = async () => 'granted'
			// The app reads the permission from the Permissions API where it can.
			const query = navigator.permissions.query.bind(navigator.permissions)
			navigator.permissions.query = async (descriptor) =>
				descriptor.name === 'notifications'
					? (Object.assign(new EventTarget(), {
							state: 'granted',
							name: 'notifications',
							onchange: null,
						}) as PermissionStatus)
					: query(descriptor)
			const subscription = {
				endpoint,
				toJSON: () => ({
					endpoint,
					keys: { p256dh: 'fake-p256dh-key', auth: 'fake-auth-secret' },
				}),
				unsubscribe: async () => {
					localStorage.removeItem(key)
					return true
				},
			}
			const registration = {
				pushManager: {
					getSubscription: async () =>
						localStorage.getItem(key) ? subscription : null,
					subscribe: async () => {
						localStorage.setItem(key, '1')
						return subscription
					},
				},
			}
			const container = Object.assign(new EventTarget(), {
				ready: Promise.resolve(registration),
				register: async () => registration,
				getRegistration: async () => registration,
			})
			Object.defineProperty(navigator, 'serviceWorker', {
				configurable: true,
				get: () => container,
			})
		},
		{
			endpoint: PUSH_ENDPOINT,
			key: SUBSCRIBED_KEY,
			subscribed: opts.subscribed ?? false,
		},
	)
}

/** Whether the browser holds a push subscription. */
export function browserSubscribed(page: Page): Promise<boolean> {
	return page.evaluate(
		(key) => localStorage.getItem(key) !== null,
		SUBSCRIBED_KEY,
	)
}

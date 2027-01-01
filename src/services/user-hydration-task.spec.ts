import type { IContainer } from 'aurelia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// ── Mocks ──────────────────────────────────────────────────────────────────

const mockWarn = vi.fn()
const mockLogger = {
	scopeTo: () => ({ info: vi.fn(), warn: mockWarn, error: vi.fn() }),
}

interface MockUser {
	id: string
	preferredLanguage?: string
}

const mockAuth: {
	ready: Promise<void>
	isAuthenticated: boolean
} = { ready: Promise.resolve(), isAuthenticated: true }
const mockUserStore = {
	current: undefined as MockUser | undefined,
	ensureLoaded: vi.fn(async (_preferredLanguage: string) => {
		return mockUserStore.current
	}),
}
const mockI18n = { getLocale: vi.fn(() => 'en') }

vi.mock('aurelia', async (importOriginal) => {
	const actual = await importOriginal<typeof import('aurelia')>()
	return {
		...actual,
		ILogger: { friendlyName: 'ILogger' },
		IContainer: { friendlyName: 'IContainer' },
		AppTask: {
			activating: (_key: unknown, fn: unknown) => fn,
		},
	}
})

vi.mock('@aurelia/i18n', () => ({
	I18N: { friendlyName: 'I18N' },
}))

// Stub the auth/user service tokens used by runUserHydration.
vi.mock('./auth-service', () => ({
	IAuthService: { friendlyName: 'IAuthService' },
}))
vi.mock('./user-store', () => ({
	IUserStore: { friendlyName: 'IUserStore' },
}))
import {
	opensOnDiscovery,
	runUserHydration,
	startUserHydration,
} from './user-hydration-task'

const hydrationHolder: { ready: Promise<void> } = { ready: Promise.resolve() }

// Container stub: routes container.get(token) to our mocks via friendlyName.
function makeContainer(): IContainer {
	return {
		get: (token: unknown) => {
			const fn = (token as { friendlyName?: string }).friendlyName
			switch (fn) {
				case 'IAuthService':
					return mockAuth
				case 'IUserStore':
					return mockUserStore
				case 'ILogger':
					return mockLogger
				case 'I18N':
					return mockI18n
				case 'IUserHydration':
					return hydrationHolder
				default:
					throw new Error(`unmocked token: ${fn ?? String(token)}`)
			}
		},
	} as unknown as IContainer
}

// Flush microtasks so a fire-and-forget promise has a chance to
// resolve before assertions run.
async function flushMicrotasks(): Promise<void> {
	await Promise.resolve()
	await Promise.resolve()
}

// ── Tests ──────────────────────────────────────────────────────────────────

describe('runUserHydration', () => {
	beforeEach(() => {
		vi.clearAllMocks()
		mockAuth.isAuthenticated = true
		mockUserStore.current = undefined
	})

	it('skips hydration when the user is not authenticated', async () => {
		mockAuth.isAuthenticated = false

		await runUserHydration(makeContainer())

		expect(mockUserStore.ensureLoaded).not.toHaveBeenCalled()
	})

	it('does NOT call ensureLoaded until auth.ready resolves (deferred-ready ordering invariant)', async () => {
		// Lock in the contract that runUserHydration awaits auth.ready
		// before touching the user service. If a refactor accidentally
		// drops the await or reorders the isAuthenticated check above it,
		// hydration would race the auth bootstrap and either fire RPCs
		// without a valid token or skip hydration on cold boots.
		mockUserStore.current = { id: 'user-1', preferredLanguage: 'ja' }
		mockUserStore.ensureLoaded.mockResolvedValue(mockUserStore.current)

		// Replace auth.ready with a deferred promise we control.
		let resolveReady!: () => void
		mockAuth.ready = new Promise<void>((resolve) => {
			resolveReady = resolve
		})

		const inFlight = runUserHydration(makeContainer())
		await flushMicrotasks()

		// auth.ready is still pending → ensureLoaded must not have run.
		expect(mockUserStore.ensureLoaded).not.toHaveBeenCalled()

		// Release auth.ready → hydration proceeds.
		resolveReady()
		await inFlight
		await flushMicrotasks()

		// Assert ensureLoaded was forwarded the normalized client locale —
		// a regression that drops the argument (reverting to the old
		// zero-arg form) would pass `undefined` to the backend Create
		// RPC on the cache-miss path and break account creation under
		// the protovalidate constraint with no signal from this suite.
		expect(mockUserStore.ensureLoaded).toHaveBeenCalledTimes(1)
		expect(mockUserStore.ensureLoaded).toHaveBeenCalledWith(
			expect.stringMatching(/^(en|ja)$/),
		)
	})

	it('goes on without the User when the load fails', async () => {
		mockUserStore.ensureLoaded.mockRejectedValueOnce(new Error('boom'))

		await expect(runUserHydration(makeContainer())).resolves.toBeUndefined()
		expect(mockWarn).toHaveBeenCalled()
	})
})

describe('startUserHydration', () => {
	it('makes the first render wait for the user on a route that reads it', async () => {
		mockAuth.isAuthenticated = false

		const waitFor = startUserHydration(makeContainer(), '/timetable')

		expect(waitFor).toBeInstanceOf(Promise)
		await waitFor
		await expect(hydrationHolder.ready).resolves.toBeUndefined()
	})

	it('lets the first render go ahead when the app opens on Discovery', async () => {
		mockAuth.isAuthenticated = false

		const waitFor = startUserHydration(makeContainer(), '/discovery')

		expect(waitFor).toBeUndefined()
		await expect(hydrationHolder.ready).resolves.toBeUndefined()
	})

	it('recognizes the Discovery route', () => {
		expect(opensOnDiscovery('/discovery')).toBe(true)
		expect(opensOnDiscovery('/discovery/')).toBe(true)
		expect(opensOnDiscovery('/discoveryx')).toBe(false)
		expect(opensOnDiscovery('/')).toBe(false)
	})
})

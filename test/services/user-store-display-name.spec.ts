import { Code, ConnectError } from '@connectrpc/connect'
import { IEventAggregator, Registration } from 'aurelia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { IEmailVerificationRpcClient } from '../../src/adapter/rpc/client/email-verification-client'
import { IUserRpcClient } from '../../src/adapter/rpc/client/user-client'
import type { User } from '../../src/entities/user'
import { IAuthService } from '../../src/services/auth-service'
import { SignedOut } from '../../src/services/events/signed-out'
import { IUserStore, UserStore } from '../../src/services/user-store'
import { createTestContainer } from '../helpers/create-container'
import { createMockAuth } from '../helpers/mock-auth'

const STORY = 'stories/merge-guest-data-on-signup'
const KEY = 'guest.displayName'

const userNamed = (displayName?: string): User =>
	({ id: 'u1', email: 'fan@example.com', displayName }) as User

const notFound = () => new ConnectError('no user', Code.NotFound)

/** A UserStore over the device's storage, as one start of the app builds it. */
function start(authenticated: boolean) {
	let signOut = () => {}
	const rpc = {
		get: vi.fn().mockRejectedValue(notFound()),
		create: vi.fn(
			async (
				_email: string,
				_language: string,
				_home: unknown,
				displayName?: string,
			) => userNamed(displayName),
		),
		setDisplayName: vi.fn(async (name: string | null) =>
			userNamed(name ?? undefined),
		),
	}
	const container = createTestContainer(
		Registration.instance(
			IAuthService,
			createMockAuth({
				isAuthenticated: authenticated,
				user: { profile: { sub: 's', email: 'fan@example.com' } } as never,
			}),
		),
		Registration.instance(IUserRpcClient, rpc as never),
		Registration.instance(IEmailVerificationRpcClient, {} as never),
		Registration.instance(IEventAggregator, {
			subscribe: (channel: unknown, callback: (e: SignedOut) => void) => {
				if (channel === SignedOut) {
					signOut = () => callback(new SignedOut('signed_out'))
				}
				return { dispose: () => {} }
			},
			publish: () => {},
		} as never),
	)
	container.register(Registration.singleton(IUserStore, UserStore))
	const store = container.get(IUserStore)
	return { store, rpc, signOut: () => signOut() }
}

describe("a guest's display name", () => {
	beforeEach(() => localStorage.clear())
	afterEach(() => localStorage.clear())

	it('is kept on the device without a call', async () => {
		const { store, rpc } = start(false)

		await store.saveDisplayName('りん')

		expect(rpc.setDisplayName).not.toHaveBeenCalled()
		expect(start(false).store.currentDisplayName).toBe('りん')
	})

	it(`@spec ${STORY} "Sign-up"`, async () => {
		localStorage.setItem(KEY, 'りん')
		const { store } = start(true)

		await store.ensureLoaded('ja')

		expect(store.currentDisplayName).toBe('りん')
		expect(localStorage.getItem(KEY)).toBeNull()
	})

	it(`@spec ${STORY} "Account created at the next start"`, async () => {
		localStorage.setItem(KEY, 'りん')
		const failed = start(true)
		failed.rpc.create.mockRejectedValueOnce(
			new ConnectError('down', Code.Unavailable),
		)
		await expect(failed.store.ensureLoaded('ja')).rejects.toThrow()
		expect(localStorage.getItem(KEY)).toBe('りん')

		const { store } = start(true)
		await store.ensureLoaded('ja')

		expect(store.currentDisplayName).toBe('りん')
		expect(localStorage.getItem(KEY)).toBeNull()
	})

	it(`@spec ${STORY} "Sign-in to an existing account"`, async () => {
		localStorage.setItem(KEY, 'りん')
		const { store, rpc } = start(true)
		rpc.get.mockResolvedValue(userNamed('Rin'))

		await store.ensureLoaded('ja')

		expect(store.currentDisplayName).toBe('Rin')
		expect(rpc.create).not.toHaveBeenCalled()
		expect(rpc.setDisplayName).not.toHaveBeenCalled()
		expect(localStorage.getItem(KEY)).toBeNull()
	})

	it(`@spec ${STORY} "Unusable value on the device"`, async () => {
		localStorage.setItem(KEY, 'a'.repeat(21))
		const { store, rpc } = start(true)

		await store.ensureLoaded('ja')

		expect(rpc.create).toHaveBeenCalledWith(
			'fan@example.com',
			'ja',
			undefined,
			undefined,
		)
		expect(store.currentDisplayName).toBeNull()
		expect(localStorage.getItem(KEY)).toBeNull()
	})

	it(`@spec ${STORY} "Next person on a shared browser"`, async () => {
		const fan = start(true)
		fan.rpc.get.mockResolvedValue(userNamed('りん'))
		await fan.store.ensureLoaded('ja')

		fan.signOut()

		expect(start(false).store.currentDisplayName).toBeNull()
	})

	it(`@spec ${STORY} "Sign-up interrupted before the cleanup"`, () => {
		localStorage.setItem(KEY, 'りん')
		const { signOut } = start(true)

		signOut()

		expect(localStorage.getItem(KEY)).toBeNull()
	})

	it(`@spec ${STORY} "Leftover removed at the next start"`, async () => {
		localStorage.setItem(KEY, 'りん')
		const { store, rpc } = start(true)
		rpc.get.mockResolvedValue(userNamed('りん'))

		await store.ensureLoaded('ja')

		expect(rpc.setDisplayName).not.toHaveBeenCalled()
		expect(store.currentDisplayName).toBe('りん')
		expect(localStorage.getItem(KEY)).toBeNull()
	})

	it(`@spec ${STORY} "Another account over a lapsed session"`, async () => {
		localStorage.setItem(KEY, 'りん')
		const { store, rpc, signOut } = start(true)
		rpc.get.mockResolvedValue(userNamed('Mika'))

		// The account switch publishes SignedOut before the new account loads.
		signOut()
		await store.ensureLoaded('ja')

		expect(store.currentDisplayName).toBe('Mika')
		expect(rpc.setDisplayName).not.toHaveBeenCalled()
		expect(localStorage.getItem(KEY)).toBeNull()
	})
})

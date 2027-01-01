import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { JourneyStatus } from '../entities/concert'
import { SignedOut } from './events/signed-out'

// ── Mocks ──────────────────────────────────────────────────────────────────

const mockLogger = {
	scopeTo: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }),
}
const mockAuth = { isAuthenticated: true }
const mockRpcClient = {
	list: vi.fn(async (): Promise<Map<string, JourneyStatus>> => new Map()),
	setStatus: vi.fn(async () => undefined),
	delete: vi.fn(async () => undefined),
	inferTracking: vi.fn(async (_eventId: string) => true),
}

type Handler = (event: unknown) => void
const subscriptions = new Map<unknown, Handler>()
const mockEa = {
	subscribe: vi.fn((channel: unknown, handler: Handler) => {
		subscriptions.set(channel, handler)
		return { dispose: vi.fn() }
	}),
	publish: vi.fn(),
}

vi.mock('aurelia', async (importOriginal) => {
	const actual = await importOriginal<typeof import('aurelia')>()
	return {
		...actual,
		resolve: vi.fn((token: unknown) => {
			const map: Record<string, unknown> = {
				ILogger: mockLogger,
				IAuthService: mockAuth,
				ITicketJourneyRpcClient: mockRpcClient,
				IEventAggregator: mockEa,
			}
			const tokenAny = token as { friendlyName?: string }
			return map[tokenAny.friendlyName ?? ''] ?? {}
		}),
		observable: actual.observable,
	}
})

import { TicketJourneyStore } from './ticket-journey-store'

describe('TicketJourneyStore', () => {
	let sut: TicketJourneyStore

	beforeEach(() => {
		vi.clearAllMocks()
		subscriptions.clear()
		mockAuth.isAuthenticated = true
		sut = new TicketJourneyStore()
	})

	describe('load', () => {
		it('populates the observable map from list (network-first)', async () => {
			mockRpcClient.list.mockResolvedValueOnce(
				new Map<string, JourneyStatus>([['e1', 'applied']]),
			)

			const map = await sut.load()

			expect(mockRpcClient.list).toHaveBeenCalledTimes(1)
			expect(map.get('e1')).toBe('applied')
			expect(sut.statusFor('e1')).toBe('applied')
		})

		it('returns an empty map without an RPC for a guest', async () => {
			mockAuth.isAuthenticated = false

			const map = await sut.load()

			expect(mockRpcClient.list).not.toHaveBeenCalled()
			expect(map.size).toBe(0)
		})
	})

	describe('setStatus — write-through', () => {
		it('updates the observable map only after the RPC succeeds', async () => {
			await sut.setStatus('e1', 'applied')

			expect(mockRpcClient.setStatus).toHaveBeenCalledWith(
				'e1',
				'applied',
				undefined,
			)
			expect(sut.statusFor('e1')).toBe('applied')
		})

		it('replaces the map reference so observers re-render', async () => {
			const before = sut.journeyMap
			await sut.setStatus('e1', 'applied')
			expect(sut.journeyMap).not.toBe(before)
		})

		it('does not update the map when the RPC fails (no desync)', async () => {
			mockRpcClient.setStatus.mockRejectedValueOnce(new Error('boom'))

			await expect(sut.setStatus('e1', 'applied')).rejects.toThrow('boom')
			expect(sut.statusFor('e1')).toBeUndefined()
		})
	})

	describe('delete — write-through', () => {
		it('drops the entry after the RPC succeeds', async () => {
			await sut.setStatus('e1', 'applied')
			await sut.delete('e1')

			expect(mockRpcClient.delete).toHaveBeenCalledWith('e1', undefined)
			expect(sut.statusFor('e1')).toBeUndefined()
		})

		it('keeps the entry when the delete RPC fails', async () => {
			await sut.setStatus('e1', 'applied')
			mockRpcClient.delete.mockRejectedValueOnce(new Error('nope'))

			await expect(sut.delete('e1')).rejects.toThrow('nope')
			expect(sut.statusFor('e1')).toBe('applied')
		})
	})

	describe('inferTracking', () => {
		it('shows Tracking once the server started tracking', async () => {
			mockRpcClient.inferTracking.mockResolvedValueOnce(true)

			expect(await sut.inferTracking('e1')).toBe(true)

			expect(mockRpcClient.inferTracking).toHaveBeenCalledWith('e1', undefined)
			expect(sut.statusFor('e1')).toBe('tracking')
		})

		it('leaves the map as it is when the server started nothing', async () => {
			await sut.setStatus('e1', 'applied')
			mockRpcClient.inferTracking.mockResolvedValueOnce(false)

			expect(await sut.inferTracking('e1')).toBe(false)

			expect(sut.statusFor('e1')).toBe('applied')
		})

		it('leaves the map as it is when the RPC fails', async () => {
			mockRpcClient.inferTracking.mockRejectedValueOnce(new Error('down'))

			await expect(sut.inferTracking('e1')).rejects.toThrow('down')

			expect(sut.statusFor('e1')).toBeUndefined()
		})
	})

	describe('load — write-through fence', () => {
		it('does not let a stale in-flight load() clobber a write that lands first', async () => {
			let releaseList: (m: Map<string, JourneyStatus>) => void = () => {}
			const listPromise = new Promise<Map<string, JourneyStatus>>((r) => {
				releaseList = r
			})
			mockRpcClient.list.mockReturnValueOnce(listPromise)

			// load() captures the write generation, then blocks on the RPC.
			const loadP = sut.load()
			// A write-through lands while the load is in flight.
			await sut.setStatus('e1', 'applied')
			// The server snapshot resolves WITHOUT the just-written status.
			releaseList(new Map<string, JourneyStatus>([['e2', 'paid']]))
			await loadP

			// The newer write-through survived; the stale snapshot did not overwrite it.
			expect(sut.statusFor('e1')).toBe('applied')
		})

		// @spec stories/track-ticket-journey "Status saved during the first load"
		it('shows the loaded statuses together with one saved during the first load', async () => {
			const { promise, resolve } =
				Promise.withResolvers<Map<string, JourneyStatus>>()
			mockRpcClient.list.mockReturnValueOnce(promise)
			const load = sut.load()

			await sut.setStatus('e1', 'applied')
			resolve(new Map<string, JourneyStatus>([['e2', 'paid']]))
			await load

			expect([...sut.journeyMap].toSorted()).toEqual([
				['e1', 'applied'],
				['e2', 'paid'],
			])
		})

		it('keeps a status removed during a load removed', async () => {
			const { promise, resolve } =
				Promise.withResolvers<Map<string, JourneyStatus>>()
			mockRpcClient.list.mockReturnValueOnce(promise)
			const load = sut.load()

			await sut.delete('e1')
			resolve(
				new Map<string, JourneyStatus>([
					['e1', 'applied'],
					['e2', 'paid'],
				]),
			)
			await load

			expect([...sut.journeyMap]).toEqual([['e2', 'paid']])
		})
	})

	describe('sign-out', () => {
		it('clears the journey map when SignedOut fires', async () => {
			await sut.setStatus('e1', 'applied')
			expect(sut.statusFor('e1')).toBe('applied')

			const handler = subscriptions.get(SignedOut)
			handler?.(new SignedOut('signed_out'))

			expect(sut.statusFor('e1')).toBeUndefined()
			expect(sut.journeyMap.size).toBe(0)
		})

		// @spec stories/track-ticket-journey "Statuses arrive after sign-out"
		it('drops statuses that arrive after sign-out', async () => {
			const list = Promise.withResolvers<Map<string, JourneyStatus>>()
			mockRpcClient.list.mockReturnValueOnce(list.promise)
			const save = Promise.withResolvers<undefined>()
			mockRpcClient.setStatus.mockReturnValueOnce(save.promise)
			const load = sut.load()
			const saved = sut.setStatus('e1', 'applied')

			subscriptions.get(SignedOut)?.(new SignedOut('signed_out'))
			list.resolve(new Map<string, JourneyStatus>([['e2', 'paid']]))
			save.resolve(undefined)
			await Promise.all([load, saved])

			expect(sut.journeyMap.size).toBe(0)
			expect(sut.known).toBe(false)
		})
	})
})

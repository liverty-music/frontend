import { IEventAggregator, Registration } from 'aurelia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { IFollowPlanRpcClient } from '../../src/adapter/rpc/client/follow-plan-client'
import type { FollowPlan } from '../../src/entities/follow-plan'
import { IAuthService } from '../../src/services/auth-service'
import {
	FollowPlanStore,
	PENDING_PAYMENT_INTERVAL_MS,
	PENDING_PAYMENT_WATCH_MS,
} from '../../src/services/follow-plan-store'
import { createTestContainer } from '../helpers/create-container'
import { createMockEventAggregator } from '../helpers/mock-snack'

const liveHouse: FollowPlan = {
	tier: 'liveHouse',
	status: 'active',
	keptArtistIds: [],
}

describe('FollowPlanStore.watchPendingPayment', () => {
	let rpc: { get: ReturnType<typeof vi.fn> }
	let sut: FollowPlanStore

	beforeEach(() => {
		vi.useFakeTimers()
		rpc = { get: vi.fn(async () => liveHouse) }
		const container = createTestContainer(
			Registration.instance(IFollowPlanRpcClient, rpc),
			Registration.instance(IAuthService, { isAuthenticated: true }),
			Registration.instance(IEventAggregator, createMockEventAggregator()),
		)
		container.register(FollowPlanStore)
		sut = container.get(FollowPlanStore)
	})

	afterEach(() => {
		vi.useRealTimers()
	})

	it('holds the tier until the plan shows it, reading it again meanwhile', async () => {
		sut.watchPendingPayment('hall')
		expect(sut.pendingTier).toBe('hall')

		await vi.advanceTimersByTimeAsync(PENDING_PAYMENT_INTERVAL_MS)
		expect(sut.pendingTier).toBe('hall')
		rpc.get.mockResolvedValue({ ...liveHouse, tier: 'hall' })
		await vi.advanceTimersByTimeAsync(PENDING_PAYMENT_INTERVAL_MS)

		expect(sut.plan?.tier).toBe('hall')
		expect(sut.pendingTier).toBeNull()
	})

	it('lets go after the watch ends without the tier', async () => {
		sut.watchPendingPayment('hall')

		await vi.advanceTimersByTimeAsync(PENDING_PAYMENT_WATCH_MS)

		expect(sut.pendingTier).toBeNull()
	})
})

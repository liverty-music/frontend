import { IEventAggregator, Registration } from 'aurelia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { IFollowPlanRpcClient } from '../../src/adapter/rpc/client/follow-plan-client'
import type { FollowPlan } from '../../src/entities/follow-plan'
import { IAuthService } from '../../src/services/auth-service'
import {
	FollowPlanStore,
	PENDING_PAYMENT_INTERVAL_MS,
	PENDING_PAYMENT_WATCH_MS,
	PLAN_POLL_INTERVAL_MS,
	PLAN_POLL_TIMEOUT_MS,
} from '../../src/services/follow-plan-store'
import { createTestContainer } from '../helpers/create-container'
import { createMockEventAggregator } from '../helpers/mock-snack'

const liveHouse: FollowPlan = {
	tier: 'liveHouse',
	status: 'active',
	keptArtistIds: [],
	billingPageAvailable: false,
}

describe('FollowPlanStore.awaitPaidTier', () => {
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

	it('holds the tier from the start of the wait until it shows', async () => {
		rpc.get.mockResolvedValueOnce(liveHouse)
		rpc.get.mockResolvedValue({ ...liveHouse, tier: 'hall' })

		const shown = sut.awaitPaidTier('hall')
		expect(sut.paymentPending).toBe(true)
		await vi.advanceTimersByTimeAsync(PLAN_POLL_INTERVAL_MS)

		expect(await shown).toBe('hall')
		expect(sut.paymentPending).toBe(false)
	})

	it('keeps holding the tier and reading the plan after the 10 seconds', async () => {
		const shown = sut.awaitPaidTier('hall')
		await vi.advanceTimersByTimeAsync(PLAN_POLL_TIMEOUT_MS)
		expect(await shown).toBeNull()
		expect(sut.paymentPending).toBe(true)

		rpc.get.mockResolvedValue({ ...liveHouse, tier: 'hall' })
		await vi.advanceTimersByTimeAsync(PENDING_PAYMENT_INTERVAL_MS)

		expect(sut.plan?.tier).toBe('hall')
		expect(sut.paymentPending).toBe(false)
	})

	it('lets go after the watch ends without the tier', async () => {
		const shown = sut.awaitPaidTier('hall')
		await vi.advanceTimersByTimeAsync(PLAN_POLL_TIMEOUT_MS)
		await shown

		await vi.advanceTimersByTimeAsync(PENDING_PAYMENT_WATCH_MS)

		expect(sut.paymentPending).toBe(false)
	})

	it('takes any paid tier when none is named', async () => {
		rpc.get.mockResolvedValue({ ...liveHouse, tier: 'arena' })

		expect(await sut.awaitPaidTier(null)).toBe('arena')
		expect(sut.paymentPending).toBe(false)
	})
})

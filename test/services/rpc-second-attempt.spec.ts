import { CheckoutService } from '@buf/liverty-music_schema.bufbuild_es/liverty_music/rpc/checkout/v1/checkout_service_pb.js'
import { FollowService } from '@buf/liverty-music_schema.bufbuild_es/liverty_music/rpc/follow/v1/follow_service_pb.js'
import { Code, ConnectError, createClient } from '@connectrpc/connect'
import {
	afterEach,
	beforeAll,
	beforeEach,
	describe,
	expect,
	it,
	vi,
} from 'vitest'

import type { AppConfig } from '../../src/config/app-config'
import { createTransport } from '../../src/services/grpc-transport'
import { loadSharedValidator } from '../../src/services/validate-interceptor'
import { ok, stubRpcServer, unavailable } from '../helpers/fake-rpc-server'
import { createMockAppConfig } from '../helpers/mock-app-config'
import { createMockAuth } from '../helpers/mock-auth'
import { createMockLogger } from '../helpers/mock-logger'

const SPEC = 'components/infrastructure/fan/web/global/app-shell'

const transportOf = (config: Partial<AppConfig> = {}) =>
	createTransport(
		createMockAuth() as never,
		createMockLogger() as never,
		createMockAppConfig(config),
	)

/** The outcome of a call, taken at once so a rejection is never unhandled. */
const outcomeOf = (call: Promise<unknown>) =>
	call.then(
		() => 'answered' as const,
		(err: unknown) => ConnectError.from(err).code,
	)

describe('a call of the fan app that fails with Unavailable', () => {
	beforeAll(async () => {
		// Imported on first use; fake timers must not wait for it.
		await loadSharedValidator()
	})

	beforeEach(() => {
		vi.useFakeTimers()
	})

	afterEach(() => {
		vi.useRealTimers()
		vi.unstubAllGlobals()
		vi.restoreAllMocks()
	})

	// @spec components/infrastructure/fan/web/global/app-shell "The server was unavailable for a moment"
	it(`@spec ${SPEC} "The server was unavailable for a moment"`, async () => {
		const server = stubRpcServer({
			'FollowService/List': [unavailable, ok()],
		})
		const outcome = outcomeOf(
			createClient(FollowService, transportOf()).list({}),
		)

		await vi.advanceTimersByTimeAsync(2000)

		expect(await outcome).toBe('answered')
		expect(server.to('FollowService/List')).toHaveLength(2)
	})

	// @spec components/infrastructure/fan/web/global/app-shell "The server stays unavailable"
	it(`@spec ${SPEC} "The server stays unavailable"`, async () => {
		const server = stubRpcServer({ 'FollowService/List': [unavailable] })
		const outcome = outcomeOf(
			createClient(FollowService, transportOf()).list({}),
		)

		await vi.advanceTimersByTimeAsync(10_000)

		expect(await outcome).toBe(Code.Unavailable)
		expect(server.to('FollowService/List')).toHaveLength(2)
	})

	// @spec components/infrastructure/fan/web/global/app-shell "Checkout confirmation fails"
	it(`@spec ${SPEC} "Checkout confirmation fails"`, async () => {
		const server = stubRpcServer({ 'CheckoutService/Confirm': [unavailable] })
		const outcome = outcomeOf(
			createClient(CheckoutService, transportOf()).confirm({
				checkoutId: { value: '0190a000-0000-7000-8000-000000000001' },
			}),
		)

		await vi.advanceTimersByTimeAsync(10_000)

		expect(await outcome).toBe(Code.Unavailable)
		expect(server.to('CheckoutService/Confirm')).toHaveLength(1)
	})

	// @spec components/infrastructure/fan/web/global/app-shell "Many devices fail at once"
	it(`@spec ${SPEC} "Many devices fail at once"`, async () => {
		// mulberry32, so that the 1,000 waits are the same in every run.
		let seed = 20261229
		vi.spyOn(Math, 'random').mockImplementation(() => {
			seed = (seed + 0x6d2b79f5) | 0
			let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
			t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
			return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32
		})
		const server = stubRpcServer({ 'FollowService/List': [unavailable] })
		const client = createClient(FollowService, transportOf())
		const failedAt = Date.now()
		const outcomes = Array.from({ length: 1000 }, () =>
			outcomeOf(client.list({})),
		)

		await vi.advanceTimersByTimeAsync(2000)
		await Promise.all(outcomes)

		const waits = server
			.to('FollowService/List')
			.slice(1000)
			.map((call) => call.at - failedAt)
		expect(waits).toHaveLength(1000)
		expect(Math.min(...waits)).toBeGreaterThanOrEqual(500)
		expect(Math.max(...waits)).toBeLessThanOrEqual(2000)
		// Each tenth of the 1.5 seconds between them holds some.
		const tenths = new Set(
			waits.map((wait) => Math.min(9, Math.floor((wait - 500) / 150))),
		)
		expect(tenths.size).toBe(10)
	})

	it('ends the wait when the time limit of the call ends', async () => {
		vi.spyOn(Math, 'random').mockReturnValue(1)
		const server = stubRpcServer({ 'FollowService/List': [unavailable] })
		const outcome = outcomeOf(
			createClient(FollowService, transportOf({ rpcTimeoutMs: 300 })).list({}),
		)

		await vi.advanceTimersByTimeAsync(300)

		expect(await outcome).toBe(Code.DeadlineExceeded)
		expect(server.to('FollowService/List')).toHaveLength(1)
	})

	it('does not send a read again for another failure', async () => {
		const server = stubRpcServer({
			'FollowService/List': [
				() =>
					new Response(JSON.stringify({ code: 'resource_exhausted' }), {
						status: 429,
						headers: { 'content-type': 'application/json' },
					}),
			],
		})
		const outcome = outcomeOf(
			createClient(FollowService, transportOf()).list({}),
		)

		await vi.advanceTimersByTimeAsync(10_000)

		expect(await outcome).toBe(Code.ResourceExhausted)
		expect(server.calls).toHaveLength(1)
	})
})

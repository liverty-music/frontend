import { Code, ConnectError } from '@connectrpc/connect'
import { describe, expect, it, vi } from 'vitest'
import {
	AlreadyPayingError,
	FollowPlanRpcClient,
} from '../../../../src/adapter/rpc/client/follow-plan-client'

/** The client with its Connect client replaced. */
function clientWith(subscribe: () => Promise<unknown>) {
	const sut = Object.create(
		FollowPlanRpcClient.prototype,
	) as FollowPlanRpcClient
	Object.assign(sut, {
		client: { subscribe: vi.fn(subscribe) },
		logger: { info: vi.fn(), warn: vi.fn() },
	})
	return sut
}

describe('FollowPlanRpcClient.subscribe', () => {
	it('reports a FailedPrecondition as AlreadyPayingError', async () => {
		const sut = clientWith(async () => {
			throw new ConnectError('already paying', Code.FailedPrecondition)
		})

		await expect(sut.subscribe('hall')).rejects.toBeInstanceOf(
			AlreadyPayingError,
		)
	})

	it('passes other failures through', async () => {
		const failure = new ConnectError('down', Code.Unavailable)
		const sut = clientWith(async () => {
			throw failure
		})

		await expect(sut.subscribe('hall')).rejects.toBe(failure)
	})

	it('returns the payment secret', async () => {
		const sut = clientWith(async () => ({
			paymentConfirmationSecret: { value: 'pi_secret' },
		}))

		await expect(sut.subscribe('arena')).resolves.toBe('pi_secret')
	})
})

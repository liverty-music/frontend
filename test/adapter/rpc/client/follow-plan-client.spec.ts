import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { Code, ConnectError } from '@connectrpc/connect'
import { describe, expect, it, vi } from 'vitest'

import {
	AlreadyPayingError,
	FollowPlanRpcClient,
	QuoteExpiredError,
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

describe('FollowPlanRpcClient quotes', () => {
	function client(methods: Record<string, unknown>) {
		const sut = Object.create(
			FollowPlanRpcClient.prototype,
		) as FollowPlanRpcClient
		Object.assign(sut, {
			client: methods,
			logger: { info: vi.fn(), warn: vi.fn() },
		})
		return sut
	}
	const quoteTime = new Date('2026-12-22T03:04:05Z')

	const nextChargeTime = new Date('2027-01-07T00:00:00Z')

	it('maps the quoted amounts, the next charge time and the quote time', async () => {
		const sut = client({
			previewTier: vi.fn(async () => ({
				quote: {
					chargeAmount: 200n,
					nextChargeAmount: 700n,
					nextChargeTime: timestampFromDate(nextChargeTime),
					quoteTime: timestampFromDate(quoteTime),
				},
			})),
		})

		await expect(sut.previewTier('arena')).resolves.toEqual({
			chargeAmountYen: 200,
			nextChargeAmountYen: 700,
			nextChargeTime,
			quoteTime,
		})
	})

	it('sends the quote time back with the change', async () => {
		const setTier = vi.fn(async () => {
			throw new ConnectError('expired', Code.Aborted)
		})
		const sut = client({ setTier })

		await expect(sut.setTier('arena', quoteTime)).rejects.toBeInstanceOf(
			QuoteExpiredError,
		)
		expect(setTier).toHaveBeenCalledWith(
			expect.objectContaining({ quoteTime: timestampFromDate(quoteTime) }),
		)
	})
})

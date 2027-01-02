// @vitest-environment node

import { OrderStatus } from '@buf/liverty-music_schema.bufbuild_es/liverty_music/entity/v1/order_pb.js'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { describe, expect, it } from 'vitest'

import { orderOf } from '../../../helpers/entities'

describe('orderFrom', () => {
	it('maps all fields from proto to entity', () => {
		const payTime = new Date('2026-11-01T01:00:00Z')

		expect(
			orderOf({
				id: { value: 'o1' },
				ticketStockId: { value: 's1' },
				status: OrderStatus.PAID,
				amount: 20_000n,
				currency: 'JPY',
				payment: { cardBrand: 'visa', cardLast4: '4242' },
				payTime: timestampFromDate(payTime),
			}),
		).toEqual({
			id: 'o1',
			ticketStockId: 's1',
			status: 'paid',
			amount: 20_000,
			currency: 'JPY',
			cardBrand: 'visa',
			cardLast4: '4242',
			payTime,
		})
	})

	// An unconfirmed Order must never look paid.
	it.each([
		[OrderStatus.REFUNDED, 'refunded'],
		[OrderStatus.PENDING, 'pending'],
		[OrderStatus.VOID, 'void'],
		[OrderStatus.UNSPECIFIED, 'unknown'],
		[99 as OrderStatus, 'unknown'],
	])('maps status %s to %s', (status, want) => {
		expect(orderOf({ status })).toMatchObject({
			status: want,
			cardLast4: '',
			payTime: null,
		})
	})
})

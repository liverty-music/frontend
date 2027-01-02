// @vitest-environment node

import { TicketStatus } from '@buf/liverty-music_schema.bufbuild_es/liverty_music/entity/v1/ticket_pb.js'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { describe, expect, it } from 'vitest'

import { ticketOf } from '../../../helpers/entities'

describe('ticketFrom', () => {
	it('maps all fields from proto to entity', () => {
		const issueTime = new Date('2026-11-01T01:00:00Z')
		const admitTime = new Date('2026-11-20T09:00:00Z')

		expect(
			ticketOf({
				id: { value: 't1' },
				eventId: { value: 'e1' },
				orderId: { value: 'o1' },
				userId: { value: 'u1' },
				resaleWithoutConsentProhibited: true,
				status: TicketStatus.ISSUED,
				issueTime: timestampFromDate(issueTime),
				admitTime: timestampFromDate(admitTime),
			}),
		).toEqual({
			id: 't1',
			eventId: 'e1',
			orderId: 'o1',
			userId: 'u1',
			resaleWithoutConsentProhibited: true,
			status: 'issued',
			issueTime,
			admitTime,
		})
	})

	it.each([
		[TicketStatus.VOIDED, 'voided'],
		[TicketStatus.UNSPECIFIED, 'unknown'],
	])('maps status %s to %s', (status, want) => {
		expect(ticketOf({ status })).toMatchObject({
			status: want,
			issueTime: null,
			admitTime: null,
		})
	})
})

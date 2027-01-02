import {
	type Ticket as ProtoTicket,
	TicketStatus as ProtoTicketStatus,
} from '@buf/liverty-music_schema.bufbuild_es/liverty_music/entity/v1/ticket_pb.js'
import { timestampDate } from '@bufbuild/protobuf/wkt'

import type { Ticket, TicketStatus } from '../../../entities/ticket'

const STATUSES: Record<number, TicketStatus> = {
	[ProtoTicketStatus.ISSUED]: 'issued',
	[ProtoTicketStatus.VOIDED]: 'voided',
}

export function ticketFrom(proto: ProtoTicket): Ticket {
	return {
		id: proto.id?.value ?? '',
		eventId: proto.eventId?.value ?? '',
		orderId: proto.orderId?.value ?? '',
		userId: proto.userId?.value ?? '',
		resaleWithoutConsentProhibited: proto.resaleWithoutConsentProhibited,
		status: STATUSES[proto.status] ?? 'unknown',
		issueTime: proto.issueTime ? timestampDate(proto.issueTime) : null,
		admitTime: proto.admitTime ? timestampDate(proto.admitTime) : null,
	}
}

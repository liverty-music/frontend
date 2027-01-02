import {
	type Order as ProtoOrder,
	OrderStatus as ProtoOrderStatus,
} from '@buf/liverty-music_schema.bufbuild_es/liverty_music/entity/v1/order_pb.js'
import { timestampDate } from '@bufbuild/protobuf/wkt'

import type { Order, OrderStatus } from '../../../entities/order'

const STATUSES: Record<number, OrderStatus> = {
	[ProtoOrderStatus.PAID]: 'paid',
	[ProtoOrderStatus.REFUNDED]: 'refunded',
	[ProtoOrderStatus.PENDING]: 'pending',
	[ProtoOrderStatus.VOID]: 'void',
}

export function orderFrom(proto: ProtoOrder): Order {
	return {
		id: proto.id?.value ?? '',
		ticketStockId: proto.ticketStockId?.value ?? '',
		status: STATUSES[proto.status] ?? 'unknown',
		// JPY yen values are whole numbers well within Number.MAX_SAFE_INTEGER.
		amount: Number(proto.amount),
		currency: proto.currency,
		cardBrand: proto.payment?.cardBrand ?? '',
		cardLast4: proto.payment?.cardLast4 ?? '',
		payTime: proto.payTime ? timestampDate(proto.payTime) : null,
	}
}

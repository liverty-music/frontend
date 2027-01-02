import { OrderSchema } from '@buf/liverty-music_schema.bufbuild_es/liverty_music/entity/v1/order_pb.js'
import { TicketSchema } from '@buf/liverty-music_schema.bufbuild_es/liverty_music/entity/v1/ticket_pb.js'
import { create, type MessageInitShape } from '@bufbuild/protobuf'

import { orderFrom } from '../../src/adapter/rpc/mapper/order-mapper'
import { ticketFrom } from '../../src/adapter/rpc/mapper/ticket-mapper'

/** The Order the app reads when the server sends `message`. */
export const orderOf = (message: MessageInitShape<typeof OrderSchema>) =>
	orderFrom(create(OrderSchema, message))

/** The Ticket the app reads when the server sends `message`. */
export const ticketOf = (message: MessageInitShape<typeof TicketSchema>) =>
	ticketFrom(create(TicketSchema, message))

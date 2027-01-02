import {
	type Notification as NotificationProto,
	NotificationType,
} from '@buf/liverty-music_schema.bufbuild_es/liverty_music/entity/v1/notification_pb.js'
import { timestampDate } from '@bufbuild/protobuf/wkt'

import type {
	Notification,
	NotificationKind,
} from '../../../entities/notification'

const KINDS: Partial<Record<NotificationType, NotificationKind>> = {
	[NotificationType.LOTTERY_WIN]: 'win',
	[NotificationType.RESALE_WIN]: 'win',
	[NotificationType.TICKET_SALE_ANNOUNCEMENT]: 'sale',
	[NotificationType.SALES_REMINDER]: 'sale',
	[NotificationType.NEW_CONCERTS]: 'concerts',
	[NotificationType.LOTTERY_LOSS]: 'lost',
	[NotificationType.RESALE_ENTRY_LAPSED]: 'lost',
	[NotificationType.RESALE_ENTRY_LOST]: 'lost',
	[NotificationType.CONCERT_CANCELLED]: 'cancelled',
	[NotificationType.ORDER_REFUNDED]: 'cancelled',
}

/**
 * The type as the push message's data names it: the proto enum's name in lower
 * case, e.g. `new_concerts`.
 */
function typeFrom(type: NotificationType): string | undefined {
	if (type === NotificationType.UNSPECIFIED) return undefined
	return NotificationType[type]?.toLowerCase()
}

/** Map a listed Notification to the entity the notification center shows. */
export function notificationFrom(proto: NotificationProto): Notification {
	return {
		id: proto.id?.value ?? '',
		kind: KINDS[proto.type] ?? 'other',
		type: typeFrom(proto.type),
		title: proto.title,
		headline: proto.body?.headline ?? '',
		detail: proto.body?.detail ?? '',
		tourTitle: proto.body?.tourTitle ?? '',
		link: proto.link || '/',
		createTime: proto.createTime
			? timestampDate(proto.createTime)
			: new Date(0),
		readTime: proto.readTime ? timestampDate(proto.readTime) : undefined,
	}
}

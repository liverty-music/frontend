import {
	NotificationSchema,
	NotificationType,
} from '@buf/liverty-music_schema.bufbuild_es/liverty_music/entity/v1/notification_pb.js'
import { create } from '@bufbuild/protobuf'
import { describe, expect, it } from 'vitest'

import { notificationFrom } from '../../../../src/adapter/rpc/mapper/notification-mapper'

describe('notificationFrom', () => {
	it.each([
		[NotificationType.NEW_CONCERTS, 'new_concerts'],
		[NotificationType.LOTTERY_LOSS, 'lottery_loss'],
		[NotificationType.UNSPECIFIED, undefined],
		// A type a newer backend sends.
		[9999 as NotificationType, undefined],
	])('names the type %s as the push message does: %s', (type, name) => {
		expect(notificationFrom(create(NotificationSchema, { type })).type).toBe(
			name,
		)
	})
})

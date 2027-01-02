import type { Event as ProtoEvent } from '@buf/liverty-music_schema.bufbuild_es/liverty_music/entity/v1/event_pb.js'

/**
 * `PublishState.CANCELLED` by its wire number: a screen maps the concerts it
 * shows, and the generated enum would bring the RPC code along with it. The
 * test checks the number against the enum.
 */
const CANCELLED = 3

/** Whether the organizer cancelled the event. */
export function isCancelled(event: ProtoEvent): boolean {
	return Number(event.publishState) === CANCELLED
}

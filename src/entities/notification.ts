/**
 * What a notification is about, which decides its card's icon and colour:
 * - `win`: a lottery or official resale application won;
 * - `sale`: a ticket sale announced or about to open;
 * - `concerts`: new concerts of a followed artist;
 * - `lost`: an application that ended without a ticket;
 * - `cancelled`: a cancelled concert or a refund;
 * - `other`: a type this build does not know yet.
 */
export type NotificationKind =
	'win' | 'sale' | 'concerts' | 'lost' | 'cancelled' | 'other'

/**
 * One notification sent to the signed-in fan, as the notification center shows
 * it. The server renders the title, body and link in the fan's language.
 *
 * @source proto/liverty_music/entity/v1/notification.proto — Notification
 */
export interface Notification {
	readonly id: string
	readonly kind: NotificationKind
	/**
	 * Its type as a push message's data names it, e.g. `new_concerts`; absent for
	 * a type this build does not know yet.
	 */
	readonly type?: string
	/** The artist's name. */
	readonly title: string
	/** What happened, the line the fan reads first. */
	readonly headline: string
	/** When and where, or what to know; '' when there is nothing to add. */
	readonly detail: string
	/** The Series' title; '' when the notification names none. */
	readonly tourTitle: string
	/** The in-app link the notification opens. */
	readonly link: string
	readonly createTime: Date
	/** When the fan read it; absent until read. */
	readonly readTime?: Date
}

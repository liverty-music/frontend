import { DI, IEventAggregator, ILogger, observable, resolve } from 'aurelia'

import { INotificationRpcClient } from '../adapter/rpc/client/notification-client'
import type { Notification } from '../entities/notification'
import { type FailureCause, failureCause } from '../failure/failure-cause'
import { IAuthService } from './auth-service'
import { SignedOut } from './events/signed-out'

export const INotificationStore = DI.createInterface<INotificationStore>(
	'INotificationStore',
	(x) => x.singleton(NotificationStore),
)

export interface INotificationStore extends NotificationStore {}

/**
 * - `loading`: the first read is in progress.
 * - `ready`: `notifications` holds the last response.
 * - `error`: the last read failed.
 */
export type NotificationListState = 'loading' | 'ready' | 'error'

/**
 * Owner of the last `NotificationService.List` response, read by the bell in
 * the shell header and by the notification center. The app shell refreshes it
 * on start and when the app returns to the foreground; marking a notification
 * read refreshes it too.
 */
export class NotificationStore {
	private readonly logger = resolve(ILogger).scopeTo('NotificationStore')
	private readonly rpcClient = resolve(INotificationRpcClient)
	private readonly auth = resolve(IAuthService)
	private readonly ea = resolve(IEventAggregator)

	@observable public notifications: readonly Notification[] = []
	@observable public state: NotificationListState = 'loading'
	/** Why the last read failed, while `state` is `error`. */
	@observable public cause: FailureCause = 'service'

	/**
	 * How many times new notifications have arrived while the app was open: a
	 * refresh after the first one raised the unread count with a notification the
	 * list did not hold. Undoing a failed `markRead` raises the count too, and is
	 * no arrival.
	 */
	@observable public arrivals = 0

	/** Whether a list has been read for the signed-in fan. */
	private listed = false

	private listing: AbortController | null = null

	constructor() {
		this.ea.subscribe(SignedOut, () => this.clear())
	}

	/** How many of the listed notifications the fan has not read. */
	public get unreadCount(): number {
		return this.notifications.filter((n) => !n.readTime).length
	}

	/**
	 * Read the list again, replacing the previous response when it arrives. A
	 * newer refresh cancels an older one, so a late response never overwrites a
	 * newer one. The previous list stays while the read is in progress and when
	 * it fails. Does nothing for a guest.
	 */
	public async refresh(): Promise<void> {
		if (!this.auth.isAuthenticated) return
		this.listing?.abort()
		const listing = new AbortController()
		this.listing = listing
		try {
			const notifications = await this.rpcClient.list(listing.signal)
			if (listing.signal.aborted) return
			const arrived = this.listed && this.bringsNew(notifications)
			this.notifications = notifications
			this.listed = true
			this.state = 'ready'
			if (arrived) this.arrivals++
		} catch (err) {
			if (listing.signal.aborted) return
			this.logger.warn('Notification list refresh failed', { error: err })
			this.cause = failureCause(err)
			this.state = 'error'
		}
	}

	/** Whether this list has more unread notifications, one of them not seen yet. */
	private bringsNew(list: readonly Notification[]): boolean {
		const known = new Set(this.notifications.map((n) => n.id))
		const unread = list.filter((n) => !n.readTime)
		return (
			unread.length > this.unreadCount && unread.some((n) => !known.has(n.id))
		)
	}

	/**
	 * Mark a notification read: optimistically, rolling back when the server
	 * refuses. It never rejects, so a failure cannot stop the caller from opening
	 * the notification's link.
	 */
	public async markRead(id: string): Promise<void> {
		const readTime = new Date()
		this.notifications = this.notifications.map((n) =>
			n.id === id && !n.readTime ? { ...n, readTime } : n,
		)
		try {
			await this.rpcClient.markRead(id)
		} catch (err) {
			this.logger.warn('Marking a notification read failed', { error: err })
			// Only this mark is undone, on the list as it is now: a refresh or a
			// sign-out may have replaced it meanwhile.
			this.notifications = this.notifications.map((n) =>
				n.readTime === readTime ? { ...n, readTime: undefined } : n,
			)
			return
		}
		await this.refresh()
	}

	/** Forget the signed-in fan's notifications. */
	public clear(): void {
		this.listing?.abort()
		this.listing = null
		this.notifications = []
		this.listed = false
		this.state = 'loading'
	}
}

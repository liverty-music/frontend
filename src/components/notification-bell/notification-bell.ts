import { bindable, queueTask } from 'aurelia'

import { animationsFinished } from '../../lib/dom/animations-finished'

/**
 * The bell in the shell header: opens the notification center. While anything
 * is unread the bell is filled and carries the number of unread notifications
 * on its top corner; with nothing unread it is an outline bell with no badge.
 * When new notifications arrive, the bell swings once and its badge pops in.
 * The host handles the click.
 */
export class NotificationBell {
	@bindable public unreadCount = 0

	/** How many times new notifications have arrived; the bell rings on each. */
	@bindable public arrivals = 0

	/** True while the bell swings and the badge pops in. */
	public ringing = false

	/** The bell and its badge, set by `ref` in the template. */
	public icon?: HTMLElement

	/**
	 * Swing and pop until both motions have ended, or were cut short because the
	 * header went off screen: nothing is left to play when it comes back.
	 */
	public arrivalsChanged(arrival: number): void {
		this.ringing = true
		// Queued, so the template has drawn the ring before its motions are read.
		queueTask(async () => {
			if (this.icon) await animationsFinished(this.icon, { subtree: true })
			// A later arrival ends its own ring.
			if (arrival === this.arrivals) this.ringing = false
		})
	}

	/**
	 * The badge's text: the count, or "999+" from a thousand on, so the badge
	 * holds at most four characters (Material 3 badges). The bell's accessible
	 * name says the same text, so it contains what is on screen (WCAG 2.5.3).
	 */
	public get badgeText(): string {
		const count = this.unreadCount
		return count > 999 ? '999+' : String(count)
	}

	/** The filled bell while something is unread, the outline one otherwise. */
	public get iconName(): string {
		return this.unreadCount > 0 ? 'bell-filled' : 'bell'
	}
}

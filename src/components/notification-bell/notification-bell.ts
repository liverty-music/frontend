import { bindable, queueTask } from 'aurelia'
import { animationsFinished } from '../../lib/dom/animations-finished'

/**
 * The bell in the shell header: opens the notification center. While anything
 * is unread the bell is filled and carries the number of unread notifications
 * on its top corner; with nothing unread it is an outline bell with no badge.
 * When the count rises, the bell swings once and its badge pops in.
 * The host handles the click.
 */
export class NotificationBell {
	/** Null while the count is not known (no list has been read yet). */
	@bindable public unreadCount: number | null = null

	/** True while the bell swings and the badge pops in. */
	public ringing = false

	/** The bell and its badge, set by `ref` in the template. */
	public icon?: HTMLElement

	/** Counts the rings, so an earlier one does not end a later one. */
	private rings = 0

	/** The count the bell last showed, null before its first one. */
	private shown: number | null = null

	public bound(): void {
		this.shown = this.unreadCount
	}

	/**
	 * Only a rise from a count the bell has shown rings it: the first count after
	 * the app starts, or after the bell comes back with a screen, does not.
	 */
	public unreadCountChanged(count: number | null): void {
		if (count !== null && this.shown !== null) {
			if (count > this.shown) this.ring()
			else this.ringing = false
		}
		this.shown = count
	}

	/**
	 * Swing and pop until both motions have ended, or were cut short because the
	 * header went off screen: nothing is left to play when it comes back.
	 */
	private ring(): void {
		const ring = ++this.rings
		this.ringing = true
		// Queued, so the template has drawn the ring before its motions are read.
		queueTask(async () => {
			if (this.icon) await animationsFinished(this.icon, { subtree: true })
			if (ring === this.rings) this.ringing = false
		})
	}

	/**
	 * The badge's text: the count, or "999+" from a thousand on, so the badge
	 * holds at most four characters (Material 3 badges). The bell's accessible
	 * name says the same text, so it contains what is on screen (WCAG 2.5.3).
	 */
	public get badgeText(): string {
		const count = this.unreadCount ?? 0
		return count > 999 ? '999+' : String(count)
	}

	/** The filled bell while something is unread, the outline one otherwise. */
	public get iconName(): string {
		return (this.unreadCount ?? 0) > 0 ? 'bell-filled' : 'bell'
	}
}

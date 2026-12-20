import { bindable } from 'aurelia'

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
			this.ringing = count > this.shown
		}
		this.shown = count
	}

	/** The swing outlasts the pop, so the badge's end must not cut it short. */
	public onAnimationEnd(event: AnimationEvent): void {
		const icon = event.currentTarget as HTMLElement
		const moving = icon
			.getAnimations({ subtree: true })
			.some((a) => a.playState === 'running')
		if (!moving) this.ringing = false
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

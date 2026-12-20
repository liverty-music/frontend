import { describe, expect, it } from 'vitest'
import { NotificationBell } from './notification-bell'

/** A bell that shows each of `counts` in turn; says which of them rang it. */
function rings(...counts: (number | null)[]): boolean[] {
	const bell = new NotificationBell()
	bell.unreadCount = counts[0]
	bell.bound()
	const rang = [bell.ringing]
	for (const count of counts.slice(1)) {
		bell.ringing = false
		bell.unreadCount = count
		bell.unreadCountChanged(count)
		rang.push(bell.ringing)
	}
	return rang
}

describe('NotificationBell', () => {
	// @spec components/infrastructure/fan/web/global/page-header "A new notification while the app is open"
	it('rings when the count rises', () => {
		expect(rings(1, 2)).toEqual([false, true])
		expect(rings(0, 1, 3)).toEqual([false, true, true])
	})

	// @spec components/infrastructure/fan/web/global/page-header "No change"
	it('does not ring for the same or a lower count', () => {
		expect(rings(2, 2, 1, 0)).toEqual([false, false, false, false])
	})

	it('does not ring when it comes back with a screen', () => {
		expect(rings(2)).toEqual([false])
	})

	// @spec components/infrastructure/fan/web/global/page-header "Opening the app with unread notifications"
	it('does not ring for the first count after the app starts', () => {
		expect(rings(null, 3)).toEqual([false, false])
		expect(rings(null, 3, 4)).toEqual([false, false, true])
	})

	it('starts over after a sign-out', () => {
		expect(rings(1, null, 3)).toEqual([false, false, false])
	})
})

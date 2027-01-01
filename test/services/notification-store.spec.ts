import { IEventAggregator, Registration } from 'aurelia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { INotificationRpcClient } from '../../src/adapter/rpc/client/notification-client'
import type { Notification } from '../../src/entities/notification'
import { IAuthService } from '../../src/services/auth-service'
import { SignedOut } from '../../src/services/events/signed-out'
import { NotificationStore } from '../../src/services/notification-store'
import { createTestContainer } from '../helpers/create-container'

function notification(id: string, read = false): Notification {
	return {
		id,
		kind: 'win',
		title: 'A',
		headline: id,
		detail: '',
		tourTitle: '',
		link: '/tickets',
		createTime: new Date('2026-11-07T00:00:00Z'),
		readTime: read ? new Date('2026-11-07T01:00:00Z') : undefined,
	}
}

describe('NotificationStore', () => {
	let rpc: {
		list: ReturnType<typeof vi.fn>
		markRead: ReturnType<typeof vi.fn>
	}
	let auth: { isAuthenticated: boolean }

	function build() {
		const container = createTestContainer(
			Registration.instance(INotificationRpcClient, rpc),
			Registration.instance(IAuthService, auth),
		)
		container.register(NotificationStore)
		return {
			store: container.get(NotificationStore),
			ea: container.get(IEventAggregator),
		}
	}

	beforeEach(() => {
		rpc = {
			list: vi.fn(async () => [notification('a'), notification('b', true)]),
			markRead: vi.fn(async () => {}),
		}
		auth = { isAuthenticated: true }
	})

	it('counts the unread notifications of the last list', async () => {
		const { store } = build()

		await store.refresh()

		expect(store.state).toBe('ready')
		expect(store.notifications).toHaveLength(2)
		expect(store.unreadCount).toBe(1)
	})

	it('reads nothing for a guest', async () => {
		auth.isAuthenticated = false
		const { store } = build()

		await store.refresh()

		expect(rpc.list).not.toHaveBeenCalled()
		expect(store.unreadCount).toBe(0)
	})

	it('keeps the previous list when a refresh fails', async () => {
		const { store } = build()
		await store.refresh()
		rpc.list.mockRejectedValueOnce(new Error('network'))

		await store.refresh()

		expect(store.state).toBe('error')
		expect(store.notifications).toHaveLength(2)
	})

	it('lets a newer refresh win over an older one still in flight', async () => {
		const { store } = build()
		let answerOlder: (v: Notification[]) => void = () => {}
		rpc.list.mockImplementationOnce(
			() => new Promise((resolve) => (answerOlder = resolve)),
		)
		rpc.list.mockResolvedValueOnce([notification('newer')])

		const older = store.refresh()
		await store.refresh()
		answerOlder([notification('older')])
		await older

		expect(store.notifications.map((n) => n.id)).toEqual(['newer'])
	})

	it('marks read optimistically and refreshes', async () => {
		const { store } = build()
		await store.refresh()
		let answer: () => void = () => {}
		rpc.markRead.mockImplementationOnce(
			() => new Promise<void>((resolve) => (answer = resolve)),
		)
		rpc.list.mockResolvedValueOnce([
			notification('a', true),
			notification('b', true),
		])

		const marking = store.markRead('a')
		expect(store.unreadCount).toBe(0)
		answer()
		await marking

		expect(rpc.markRead).toHaveBeenCalledWith('a')
		expect(rpc.list).toHaveBeenCalledTimes(2)
		expect(store.unreadCount).toBe(0)
	})

	it('rolls back without rejecting when marking fails', async () => {
		const { store } = build()
		await store.refresh()
		rpc.markRead.mockRejectedValueOnce(new Error('network'))

		await expect(store.markRead('a')).resolves.toBeUndefined()

		expect(store.unreadCount).toBe(1)
	})

	it('forgets the notifications on sign-out', async () => {
		const { store, ea } = build()
		await store.refresh()

		ea.publish(new SignedOut('signed_out'))

		expect(store.notifications).toEqual([])
		expect(store.unreadCount).toBe(0)
	})

	it('keeps the list empty when a mark fails after the sign-out', async () => {
		const { store, ea } = build()
		await store.refresh()
		let refuse!: (err: Error) => void
		rpc.markRead.mockReturnValueOnce(
			new Promise((_, reject) => {
				refuse = reject
			}),
		)
		const marking = store.markRead('a')
		ea.publish(new SignedOut('signed_out'))
		refuse(new Error('network'))
		await marking
		expect(store.notifications).toEqual([])
	})

	describe('arrivals', () => {
		/** The arrivals counted after the store has read each of `lists` in turn. */
		async function arrivals(...lists: Notification[][]): Promise<number[]> {
			const { store } = build()
			const counted: number[] = []
			for (const list of lists) {
				rpc.list.mockResolvedValueOnce(list)
				await store.refresh()
				counted.push(store.arrivals)
			}
			return counted
		}
		const a = notification('a')
		const b = notification('b')

		// @spec components/infrastructure/fan/web/global/page-header "A new notification while the app is open"
		it('counts a refresh that brings a new unread notification', async () => {
			expect(await arrivals([a], [b, a])).toEqual([0, 1])
			expect(await arrivals([], [a], [b, a])).toEqual([0, 1, 2])
		})

		// @spec components/infrastructure/fan/web/global/page-header "Opening the app with unread notifications"
		it('does not count the first list', async () => {
			expect(await arrivals([a, b])).toEqual([0])
		})

		// @spec components/infrastructure/fan/web/global/page-header "No change"
		it('does not count a list whose unread count stays or falls', async () => {
			expect(await arrivals([a], [a])).toEqual([0, 0])
			expect(await arrivals([a, b], [a])).toEqual([0, 0])
			expect(await arrivals([a], [b, notification('a', true)])).toEqual([0, 0])
		})

		it('does not count a notification that is unread again', async () => {
			const { store } = build()
			rpc.list.mockResolvedValue([a])
			await store.refresh()
			rpc.markRead.mockRejectedValueOnce(new Error('network'))
			await store.markRead('a')
			expect(store.unreadCount).toBe(1)
			expect(store.arrivals).toBe(0)

			// The server answers with a list from before the fan read it.
			await store.markRead('a')
			expect(store.unreadCount).toBe(1)
			expect(store.arrivals).toBe(0)
		})

		it('counts a notification once when a mark fails after it arrived', async () => {
			const { store } = build()
			rpc.list.mockResolvedValueOnce([a])
			await store.refresh()
			let refuse!: (err: Error) => void
			rpc.markRead.mockReturnValueOnce(
				new Promise((_, reject) => {
					refuse = reject
				}),
			)
			const marking = store.markRead('a')
			rpc.list.mockResolvedValue([b, a])
			await store.refresh()
			refuse(new Error('network'))
			await marking
			expect(store.notifications).toEqual([b, a])

			await store.refresh()
			expect(store.arrivals).toBe(1)
		})

		it('starts over after a sign-out', async () => {
			const { store, ea } = build()
			await store.refresh()
			ea.publish(new SignedOut('signed_out'))
			rpc.list.mockResolvedValueOnce([a, b])
			await store.refresh()
			expect(store.arrivals).toBe(0)
		})
	})
})

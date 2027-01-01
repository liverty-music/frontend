import { beforeEach, describe, expect, it } from 'vitest'

import { QuestStore } from './quest-store'

const SPEC = 'components/entity/quest'

describe('QuestStore', () => {
	beforeEach(() => {
		localStorage.clear()
		sessionStorage.clear()
	})

	it(`@spec ${SPEC} "Share pressed"`, () => {
		new QuestStore().recordShare('share-lineup')

		expect(new QuestStore().shared.has('share-lineup')).toBe(true)
	})

	it('keeps a share pressed in another window of this device', () => {
		const first = new QuestStore()
		const second = new QuestStore()

		first.recordShare('share-tier-list')
		second.recordShare('share-lineup')

		expect([...new QuestStore().shared].sort()).toEqual([
			'share-lineup',
			'share-tier-list',
		])
	})

	it(`@spec ${SPEC} "Another device"`, () => {
		// Another device has its own storage, which holds no press.
		expect(new QuestStore().shared.has('share-tier-list')).toBe(false)
	})

	it('keeps a declined Quest and its seat for the session', () => {
		const store = new QuestStore()
		store.keepSeats(
			new Map([['hype', { dateKey: '2027-01-09', lane: 'home' }]]),
		)
		store.open('hype')
		store.decline('hype')

		const back = new QuestStore()
		expect(back.declined.has('hype')).toBe(true)
		expect(back.opened.has('hype')).toBe(false)
		expect(back.declinedSeats).toEqual([
			{ dateKey: '2027-01-09', lane: 'home' },
		])

		// The next session starts with an empty session storage.
		sessionStorage.clear()
		expect(new QuestStore().declined.size).toBe(0)
	})

	it('reports a ticket as shown once a session', () => {
		expect(new QuestStore().markShown('push')).toBe(true)
		expect(new QuestStore().markShown('push')).toBe(false)
	})

	it('reads a broken value as nothing', () => {
		sessionStorage.setItem('quest.seats', '{"hype":{"lane":"sideways"}}')
		sessionStorage.setItem('quest.declined', 'not json')

		const store = new QuestStore()

		expect(store.seats.size).toBe(0)
		expect(store.declined.size).toBe(0)
	})
})

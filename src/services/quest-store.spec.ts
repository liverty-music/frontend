import { IEventAggregator } from 'aurelia'
import { beforeEach, describe, expect, it } from 'vitest'

import { createTestContainer } from '../../test/helpers/create-container'
import { SignedOut } from './events/signed-out'
import { QuestStore } from './quest-store'

const SPEC = 'components/entity/quest'

describe('QuestStore', () => {
	beforeEach(() => {
		localStorage.clear()
		sessionStorage.clear()
	})

	it(`@spec ${SPEC} "Share pressed"`, () => {
		createTestContainer().invoke(QuestStore).recordShare('share-lineup')

		expect(
			createTestContainer().invoke(QuestStore).shared.has('share-lineup'),
		).toBe(true)
	})

	it('keeps a share pressed in another window of this device', () => {
		const first = createTestContainer().invoke(QuestStore)
		const second = createTestContainer().invoke(QuestStore)

		first.recordShare('share-tier-list')
		second.recordShare('share-lineup')

		expect([...createTestContainer().invoke(QuestStore).shared].sort()).toEqual(
			['share-lineup', 'share-tier-list'],
		)
	})

	it(`@spec ${SPEC} "Another device"`, () => {
		// Another device has its own storage, which holds no press.
		expect(
			createTestContainer().invoke(QuestStore).shared.has('share-tier-list'),
		).toBe(false)
	})

	it('keeps a declined Quest and its seat for the session', () => {
		const store = createTestContainer().invoke(QuestStore)
		store.keepSeats(
			new Map([['hype', { dateKey: '2027-01-09', lane: 'home' }]]),
		)
		store.open('hype')
		store.decline('hype')

		const back = createTestContainer().invoke(QuestStore)
		expect(back.declined.has('hype')).toBe(true)
		expect(back.opened.has('hype')).toBe(false)
		expect(back.declinedSeats).toEqual([
			{ dateKey: '2027-01-09', lane: 'home' },
		])

		// The next session starts with an empty session storage.
		sessionStorage.clear()
		expect(createTestContainer().invoke(QuestStore).declined.size).toBe(0)
	})

	it('reports a ticket as shown once a session', () => {
		expect(createTestContainer().invoke(QuestStore).markShown('push')).toBe(
			true,
		)
		expect(createTestContainer().invoke(QuestStore).markShown('push')).toBe(
			false,
		)
	})

	it('reads a broken value as nothing', () => {
		sessionStorage.setItem('quest.seats', '{"hype":{"lane":"sideways"}}')
		sessionStorage.setItem('quest.declined', 'not json')

		const store = createTestContainer().invoke(QuestStore)

		expect(store.seats.size).toBe(0)
		expect(store.declined.size).toBe(0)
	})

	it("forgets the fan's tickets on sign-out, keeping the device's shares", () => {
		const container = createTestContainer()
		const sut = container.invoke(QuestStore)
		sut.decline('follow')
		sut.open('hype')
		sut.markShown('hype')
		sut.keepSeats(new Map([['hype', { dateKey: '2027-02-01', lane: 'home' }]]))
		sut.recordShare('share-lineup')

		container.get(IEventAggregator).publish(new SignedOut())

		for (const store of [sut, container.invoke(QuestStore)]) {
			expect(store.declined.size).toBe(0)
			expect(store.opened.size).toBe(0)
			expect(store.seats.size).toBe(0)
			expect(store.shared.has('share-lineup')).toBe(true)
		}
		expect(sut.markShown('hype')).toBe(true)
	})
})

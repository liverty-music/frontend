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

	it('keeps a declined Quest and its place for the session', () => {
		const store = createTestContainer().invoke(QuestStore)
		store.open('hype')
		store.decline('hype', { dateKey: '2027-01-09', lane: 'home' })

		const back = createTestContainer().invoke(QuestStore)
		expect(back.declined.has('hype')).toBe(true)
		expect(back.opened.has('hype')).toBe(false)
		expect(back.declinedPlaces).toEqual([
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
		sessionStorage.setItem('quest.places', '[{"lane":"sideways"},null]')
		sessionStorage.setItem('quest.declined', 'not json')

		const store = createTestContainer().invoke(QuestStore)

		expect(store.places).toEqual([])
		expect(store.declined.size).toBe(0)
	})

	it("forgets the fan's tickets on sign-out, keeping the device's shares", () => {
		const container = createTestContainer()
		const sut = container.invoke(QuestStore)
		sut.decline('follow', { dateKey: '2027-02-01', lane: 'near' })
		sut.open('hype')
		sut.markShown('hype')
		sut.keepPlaces([{ dateKey: '2027-02-01', lane: 'home' }])
		sut.recordShare('share-lineup')

		container.get(IEventAggregator).publish(new SignedOut('signed_out'))

		for (const store of [sut, container.invoke(QuestStore)]) {
			expect(store.declined.size).toBe(0)
			expect(store.opened.size).toBe(0)
			expect(store.places).toEqual([])
			expect(store.declinedPlaces).toEqual([])
			expect(store.shared.has('share-lineup')).toBe(true)
		}
		expect(sut.markShown('hype')).toBe(true)
	})
})

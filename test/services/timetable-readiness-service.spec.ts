import { DI, Registration } from 'aurelia'
import { describe, expect, it, vi } from 'vitest'

import { IConcertStore } from '../../src/services/concert-store'
import { IFollowStore } from '../../src/services/follow-store'
import { IOnboardingService } from '../../src/services/onboarding-service'
import { ITimetableReadinessService } from '../../src/services/timetable-readiness-service'

/** Three follows, each with a concert in 2999 except those in `none`. */
function setup(none: string[] = [], fail: string[] = []) {
	const found = new Set<string>()
	const listByArtist = vi.fn(async (id: string) => {
		if (fail.includes(id)) throw new Error('offline')
		if (none.includes(id)) return []
		return [
			{ event: { localDate: { value: { year: 2999, month: 1, day: 1 } } } },
		]
	})
	const container = DI.createContainer().register(
		Registration.instance(IFollowStore, {
			followedCount: 3,
			followedArtists: [{ id: 'a' }, { id: 'b' }, { id: 'c' }],
			ensureLoaded: async () => {},
		}),
		Registration.instance(IConcertStore, {
			artistsWithConcerts: found,
			get artistsWithConcertsCount() {
				return found.size
			},
			addArtistWithConcerts: (id: string) => found.add(id),
			listByArtist,
		}),
		Registration.instance(IOnboardingService, { isOnboarding: true }),
	)
	return { service: container.get(ITimetableReadinessService), listByArtist }
}

describe('TimetableReadinessService', () => {
	it('is ready once the lookups a page load forgot are made again', async () => {
		const { service, listByArtist } = setup()
		expect(service.isReady).toBe(false)

		await service.refresh()

		expect(service.isReady).toBe(true)
		await service.refresh()
		expect(listByArtist).toHaveBeenCalledTimes(3)
	})

	it('asks again about an artist it found no concert for', async () => {
		const none = ['a', 'b', 'c']
		const { service } = setup(none)
		await service.refresh()
		expect(service.isReady).toBe(false)

		// Their concerts were published meanwhile.
		none.length = 0
		await service.refresh()

		expect(service.isReady).toBe(true)
	})

	it('counts nothing for an artist without a concert or with a failed lookup', async () => {
		const { service } = setup(['b'], ['c'])

		await service.refresh()

		// One of three with a concert: 2/5 + 1/3.
		expect(service.readiness).toBeCloseTo(2 / 5 + 1 / 3)
		expect(service.isReady).toBe(false)
	})
})

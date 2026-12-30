import { IRouter } from '@aurelia/router'
/**
 * Timetable on the real follow, journey and concert stores, while a choice of
 * the fan is still being saved.
 */
import { EventSchema } from '@buf/liverty-music_schema.bufbuild_es/liverty_music/entity/v1/event_pb.js'
import { create } from '@bufbuild/protobuf'
import { Registration } from 'aurelia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
	IConcertRpcClient,
	type ProximityGroup,
} from '../../src/adapter/rpc/client/concert-client'
import { IFollowRpcClient } from '../../src/adapter/rpc/client/follow-client'
import { ITicketJourneyRpcClient } from '../../src/adapter/rpc/client/ticket-journey-client'
import type { JourneyStatus } from '../../src/entities/concert'
import type { FollowedArtist } from '../../src/entities/follow'
import { TimetableRoute } from '../../src/routes/timetable/timetable-route'
import { IAuthService } from '../../src/services/auth-service'
import { IFollowPlanStore } from '../../src/services/follow-plan-store'
import { IFollowStore } from '../../src/services/follow-store'
import { IGuideService } from '../../src/services/guide-service'
import { IHapticService } from '../../src/services/haptic-service'
import { IOnboardingService } from '../../src/services/onboarding-service'
import { IPromptCardService } from '../../src/services/prompt-card-service'
import { IPurchasedTicketStore } from '../../src/services/purchased-ticket-store'
import { IResumeRevalidator } from '../../src/services/resume-revalidator'
import { ITicketJourneyStore } from '../../src/services/ticket-journey-store'
import { IUserStore } from '../../src/services/user-store'
import { createTestContainer } from '../helpers/create-container'

const YORUSHIKA = {
	artist: { id: 'yorushika', name: 'ヨルシカ', mbid: '' },
	hype: 'home',
} satisfies FollowedArtist

/** Far ahead: the Timetable leaves out concerts before today. */
const DATE = { value: { year: 2099, month: 7, day: 15 } }
const concert = (id: string) => ({
	event: create(EventSchema, { id: { value: id }, localDate: DATE }),
	artists: [{ id: { value: 'yorushika' }, name: { value: 'ヨルシカ' } }],
})
/** Two concerts in the AWAY lane, which only the level Away matches. */
const AWAY_LANE = [
	{
		date: DATE,
		home: [],
		nearby: [],
		away: [concert('one'), concert('two')],
	},
] as unknown as ProximityGroup[]

describe('TimetableRoute, while a choice is being saved', () => {
	const followRpc = {
		list: vi.fn(),
		follow: vi.fn(),
		unfollow: vi.fn(),
		setHype: vi.fn(),
	}
	const concertRpc = { listFollowed: vi.fn() }
	const journeyRpc = { list: vi.fn(), setStatus: vi.fn() }

	beforeEach(() => {
		localStorage.clear()
		// Each answer is made of new objects, as the RPC client makes them.
		followRpc.list
			.mockReset()
			.mockImplementation(async () => [structuredClone(YORUSHIKA)])
		followRpc.setHype.mockReset().mockImplementation(async () => {})
		concertRpc.listFollowed
			.mockReset()
			.mockImplementation(async () => AWAY_LANE)
		journeyRpc.list.mockReset().mockImplementation(async () => new Map())
		journeyRpc.setStatus.mockReset().mockImplementation(async () => {})
	})

	function setup() {
		const container = createTestContainer(
			Registration.instance(IFollowRpcClient, followRpc),
			Registration.instance(IConcertRpcClient, concertRpc),
			Registration.instance(ITicketJourneyRpcClient, journeyRpc),
			Registration.instance(IAuthService, {
				isAuthenticated: true,
				user: { profile: { sub: 'fan' } },
			}),
			Registration.instance(IUserStore, {
				needsHome: false,
				currentHome: 'JP-13',
			}),
			Registration.instance(IPurchasedTicketStore, {
				load: async () => new Map(),
			}),
			Registration.instance(IFollowPlanStore, {}),
			Registration.instance(IOnboardingService, { finish: () => {} }),
			Registration.instance(IPromptCardService, { rearm: () => {} }),
			Registration.instance(IHapticService, { confirm: () => {} }),
			Registration.instance(IGuideService, {}),
			Registration.instance(IResumeRevalidator, {}),
			Registration.instance(IRouter, {}),
			TimetableRoute,
		)
		/** The Timetable as the router opens it: a new instance on each visit. */
		const open = () => {
			const route = container.invoke(TimetableRoute)
			const loaded = route.loadData()
			// The first render: a timetable drawn on an earlier visit shows now.
			route.binding()
			return {
				loaded,
				/** Each shown concert: whether it is highlighted, and its status. */
				shown: () =>
					route.dateGroups
						.flatMap((g) => g.away)
						.map((c) => [c.id, c.matched, c.journeyStatus]),
			}
		}
		return {
			open,
			follows: container.get(IFollowStore),
			journeys: container.get(ITicketJourneyStore),
		}
	}

	type Visit = ReturnType<ReturnType<typeof setup>['open']>
	const highlights = (visit: Visit) =>
		visit.shown().map(([, matched]) => matched)
	const statuses = (visit: Visit) =>
		visit.shown().map(([id, , status]) => [id, status])

	// @spec stories/set-hype-for-an-artist "Timetable opened while a level is being saved"
	it('highlights for a level that is still being saved', async () => {
		const save = Promise.withResolvers<undefined>()
		followRpc.setHype.mockReturnValueOnce(save.promise)
		const app = setup()
		await app.follows.listFollowed()

		const saved = app.follows.setHype('yorushika', 'away')
		// The follow list the Timetable reads still says Home.
		const visit = app.open()
		await visit.loaded

		expect(highlights(visit)).toEqual([true, true])
		save.resolve(undefined)
		await saved
	})

	it('highlights for a level picked while the concerts are still loading', async () => {
		const concerts = Promise.withResolvers<ProximityGroup[]>()
		concertRpc.listFollowed.mockReturnValueOnce(concerts.promise)
		const app = setup()
		const visit = app.open()
		await vi.waitFor(() => expect(app.follows.follows.size).toBe(1))

		await app.follows.setHype('yorushika', 'away')
		concerts.resolve(AWAY_LANE)
		await visit.loaded

		expect(highlights(visit)).toEqual([true, true])
	})

	// @spec stories/track-ticket-journey "Status saved during the first load"
	it('shows the loaded statuses and one saved during the first load', async () => {
		const list = Promise.withResolvers<Map<string, JourneyStatus>>()
		journeyRpc.list.mockReturnValueOnce(list.promise)
		const app = setup()
		const visit = app.open()

		await app.journeys.setStatus('two', 'applied')
		list.resolve(new Map([['one', 'paid']]))
		await visit.loaded

		expect(statuses(visit)).toEqual([
			['one', 'paid'],
			['two', 'applied'],
		])
	})

	it('shows a status saved while the concerts are still loading', async () => {
		const concerts = Promise.withResolvers<ProximityGroup[]>()
		concertRpc.listFollowed.mockReturnValueOnce(concerts.promise)
		const app = setup()
		const visit = app.open()
		await vi.waitFor(() => expect(app.journeys.known).toBe(true))

		await app.journeys.setStatus('two', 'applied')
		concerts.resolve(AWAY_LANE)
		await visit.loaded

		expect(statuses(visit)).toEqual([
			['one', undefined],
			['two', 'applied'],
		])
	})

	describe('opened again', () => {
		it('never shows the level from before the one being saved', async () => {
			const save = Promise.withResolvers<undefined>()
			followRpc.setHype.mockReturnValueOnce(save.promise)
			const app = setup()
			const first = app.open()
			await first.loaded
			expect(highlights(first)).toEqual([false, false])

			const saved = app.follows.setHype('yorushika', 'away')
			const second = app.open()

			expect(highlights(second)).not.toContain(false)
			await second.loaded
			expect(highlights(second)).toEqual([true, true])
			save.resolve(undefined)
			await saved
		})

		it('never shows a level that was refused since', async () => {
			const save = Promise.withResolvers<undefined>()
			followRpc.setHype.mockReturnValueOnce(save.promise)
			const app = setup()
			await app.follows.listFollowed()
			const saved = app.follows.setHype('yorushika', 'away')
			const first = app.open()
			await first.loaded
			expect(highlights(first)).toEqual([true, true])

			save.reject(new Error('unavailable'))
			await expect(saved).rejects.toThrow('unavailable')
			const second = app.open()

			expect(highlights(second)).not.toContain(true)
			await second.loaded
			expect(highlights(second)).toEqual([false, false])
		})

		it('shows what it drew before at once when nothing changed', async () => {
			const app = setup()
			await app.open().loaded
			// Another screen reads the same follow list again.
			await app.follows.listFollowed()

			expect(highlights(app.open())).toEqual([false, false])
		})

		it('shows a status saved on another screen at once', async () => {
			const app = setup()
			await app.open().loaded
			await app.journeys.setStatus('two', 'applied')

			expect(statuses(app.open())).toEqual([
				['one', undefined],
				['two', 'applied'],
			])
		})
	})
})

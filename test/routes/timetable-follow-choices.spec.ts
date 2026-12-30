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
		followRpc.list.mockReset().mockImplementation(async () => [YORUSHIKA])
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
		const route = container.get(TimetableRoute)
		return {
			route,
			follows: container.get(IFollowStore),
			journeys: container.get(ITicketJourneyStore),
			/** Each shown concert: whether it is highlighted, and its status. */
			shown: () =>
				route.dateGroups
					.flatMap((g) => g.away)
					.map((c) => [c.id, c.matched, c.journeyStatus]),
		}
	}

	// @spec stories/set-hype-for-an-artist "Timetable opened while a level is being saved"
	it('highlights for a level that is still being saved', async () => {
		const save = Promise.withResolvers<undefined>()
		followRpc.setHype.mockReturnValueOnce(save.promise)
		const app = setup()
		await app.follows.listFollowed()

		const saved = app.follows.setHype('yorushika', 'away')
		// The follow list the Timetable reads still says Home.
		await app.route.loadData()

		expect(app.shown()).toEqual([
			['one', true, undefined],
			['two', true, undefined],
		])
		save.resolve(undefined)
		await saved
	})

	it('highlights for a level picked while the concerts are still loading', async () => {
		const concerts = Promise.withResolvers<ProximityGroup[]>()
		concertRpc.listFollowed.mockReturnValueOnce(concerts.promise)
		const app = setup()
		const load = app.route.loadData()
		await vi.waitFor(() => expect(app.follows.follows.size).toBe(1))

		await app.follows.setHype('yorushika', 'away')
		concerts.resolve(AWAY_LANE)
		await load

		expect(app.shown().map(([, matched]) => matched)).toEqual([true, true])
	})

	// @spec stories/track-ticket-journey "Status saved during the first load"
	it('shows the loaded statuses and one saved during the first load', async () => {
		const statuses = Promise.withResolvers<Map<string, JourneyStatus>>()
		journeyRpc.list.mockReturnValueOnce(statuses.promise)
		const app = setup()
		const load = app.route.loadData()

		await app.journeys.setStatus('two', 'applied')
		statuses.resolve(new Map([['one', 'paid']]))
		await load

		expect(app.shown().map(([id, , status]) => [id, status])).toEqual([
			['one', 'paid'],
			['two', 'applied'],
		])
	})

	it('shows a status saved while the concerts are still loading', async () => {
		const concerts = Promise.withResolvers<ProximityGroup[]>()
		concertRpc.listFollowed.mockReturnValueOnce(concerts.promise)
		const app = setup()
		const load = app.route.loadData()
		await vi.waitFor(() => expect(app.journeys.known).toBe(true))

		await app.journeys.setStatus('two', 'applied')
		concerts.resolve(AWAY_LANE)
		await load

		expect(app.shown().map(([id, , status]) => [id, status])).toEqual([
			['one', undefined],
			['two', 'applied'],
		])
	})
})

/**
 * My Artists saving through the real follow store, RPC client and transport, so
 * that the calls counted are the ones that leave the app.
 */
import { DI, IEventAggregator, Registration } from 'aurelia'
import {
	afterEach,
	beforeAll,
	beforeEach,
	describe,
	expect,
	it,
	vi,
} from 'vitest'

import { Snack } from '../../shared/ui/snack-bar/snack'
import { createTestContainer } from '../helpers/create-container'
import {
	type Answer,
	ok,
	stubRpcServer,
	unavailable,
} from '../helpers/fake-rpc-server'
import { createMockFollowPlanStore } from '../helpers/mock-rpc-clients'

const mockIRouter = DI.createInterface('IRouter')
const mockIOnboardingService = DI.createInterface('IOnboardingService')
const mockIAuthService = DI.createInterface('IAuthService')
const mockIGuideService = DI.createInterface('IGuideService')
const mockIFollowPlanStore = DI.createInterface('IFollowPlanStore')

vi.mock('../../src/services/prompt-card-service', () => ({
	IPromptCardService: DI.createInterface('IPromptCardService', (x) =>
		x.instance({ cardFor: () => null, endVisit: () => {}, rearm: () => {} }),
	),
}))
vi.mock('../../src/services/follow-plan-store', () => ({
	IFollowPlanStore: mockIFollowPlanStore,
}))
vi.mock('@aurelia/router', async (importOriginal) => ({
	...(await importOriginal<typeof import('@aurelia/router')>()),
	get IRouter() {
		return mockIRouter
	},
}))
vi.mock('../../src/services/onboarding-service', () => ({
	IOnboardingService: mockIOnboardingService,
}))
vi.mock('../../src/services/auth-service', () => ({
	IAuthService: mockIAuthService,
}))
vi.mock('../../src/services/guide-service', () => ({
	IGuideService: mockIGuideService,
}))
vi.mock('../../src/services/user-store', () => ({
	IUserStore: DI.createInterface('IUserStore', (x) =>
		x.instance({ needsHome: false, currentHome: 'JP-13' }),
	),
}))

const { MyArtistsRoute } =
	await import('../../src/routes/my-artists/my-artists-route')
const { IFollowStore } = await import('../../src/services/follow-store')
const { IConcertStore } = await import('../../src/services/concert-store')
const { IHapticService } = await import('../../src/services/haptic-service')
const { INotificationPromptService } =
	await import('../../src/services/notification-prompt-service')
const { loadSharedValidator } =
	await import('../../src/services/validate-interceptor')

const APP_SHELL = 'components/infrastructure/fan/web/global/app-shell'
const SPEC = 'components/infrastructure/fan/web/route/my-artists'

const id = (n: number) => `0190a000-0000-7000-8000-00000000000${n}`
const followed = (n: number, name: string, hype = 'HYPE_TYPE_HOME') => ({
	artist: { id: { value: id(n) }, name: { value: name } },
	hype,
})
const THREE = [
	followed(1, 'RADWIMPS'),
	followed(2, 'ONE OK ROCK'),
	followed(3, 'Aimer'),
]

/** Longer than the longest wait before a second attempt. */
const AFTER_THE_WAIT = 2000

describe('MyArtistsRoute, saving through the transport', () => {
	beforeAll(async () => {
		// Imported on first use; fake timers must not wait for it.
		await loadSharedValidator()
	})

	beforeEach(() => {
		vi.useFakeTimers()
		localStorage.clear()
	})

	afterEach(() => {
		vi.useRealTimers()
		vi.unstubAllGlobals()
		vi.restoreAllMocks()
	})

	async function open(answers: Record<string, Answer[]>, list = THREE) {
		const server = stubRpcServer({
			'FollowService/List': [ok({ artists: list })],
			...answers,
		})
		const container = createTestContainer(
			Registration.instance(mockIFollowPlanStore, createMockFollowPlanStore()),
			Registration.instance(mockIRouter, { load: vi.fn() }),
			Registration.instance(mockIOnboardingService, {
				isOnboarding: false,
				followsTierStory: false,
			}),
			Registration.instance(mockIAuthService, {
				isAuthenticated: true,
				getAccessToken: async () => 'token',
				user: { profile: { sub: 'fan' } },
			}),
			Registration.instance(mockIGuideService, {
				request: vi.fn(),
				acted: vi.fn(),
				dismiss: vi.fn(),
			}),
			Registration.instance(IConcertStore, {
				invalidateFollowerCache: vi.fn(),
			}),
			Registration.instance(IHapticService, { confirm: vi.fn() }),
			Registration.instance(INotificationPromptService, {
				pushState: async () => 'granted',
			}),
		)
		container.register(MyArtistsRoute)
		const sut = container.get(MyArtistsRoute)
		const snacks: Snack[] = []
		container
			.get(IEventAggregator)
			.subscribe(Snack, (snack: Snack) => snacks.push(snack))
		const load = sut.loadArtists()
		await vi.advanceTimersByTimeAsync(0)
		await load

		/** Removes the artist and lets the Undo message go, which saves it. */
		const unfollow = async (index: number) => {
			sut.unfollowArtist(sut.artists[index])
			snacks.at(-1)?.options?.onDismiss?.()
			await vi.advanceTimersByTimeAsync(0)
		}
		const pick = async (hype: 'away' | 'nearby') => {
			sut.onHypeInput(sut.artists[0], hype)
			await vi.advanceTimersByTimeAsync(0)
		}
		return {
			sut,
			server,
			unfollow,
			pick,
			store: container.get(IFollowStore),
			names: () => sut.artists.map((a) => a.artist.name),
			messages: () => snacks.map((s) => s.message),
		}
	}

	// @spec components/infrastructure/fan/web/global/app-shell "Hype level on My Artists"
	it(`@spec ${APP_SHELL} "Hype level on My Artists"`, async () => {
		const page = await open({ 'FollowService/SetHype': [unavailable] })

		await page.pick('away')
		await vi.advanceTimersByTimeAsync(499)
		expect(page.server.to('FollowService/SetHype')).toHaveLength(1)
		await vi.advanceTimersByTimeAsync(AFTER_THE_WAIT - 499)
		expect(page.server.to('FollowService/SetHype')).toHaveLength(2)

		await vi.advanceTimersByTimeAsync(10_000)
		expect(page.server.to('FollowService/SetHype')).toHaveLength(2)
		expect(page.sut.artists[0].hype).toBe('home')
		expect(page.messages()).toContain('myArtists.failedHype')
	})

	// @spec components/infrastructure/fan/web/route/my-artists "Second attempt succeeds"
	it(`@spec ${SPEC} "Second attempt succeeds"`, async () => {
		const page = await open({
			'FollowService/Unfollow': [unavailable, ok()],
		})

		await page.unfollow(2)
		await vi.advanceTimersByTimeAsync(AFTER_THE_WAIT)

		expect(page.server.to('FollowService/Unfollow')).toHaveLength(2)
		expect(page.names()).toEqual(['RADWIMPS', 'ONE OK ROCK'])
		expect(page.store.followedIds.has(id(3))).toBe(false)
		// Only the message with Undo.
		expect(page.messages()).toEqual(['myArtists.unfollowed name=Aimer'])
	})

	// @spec components/infrastructure/fan/web/route/my-artists "Both attempts fail"
	it(`@spec ${SPEC} "Both attempts fail"`, async () => {
		const page = await open({ 'FollowService/Unfollow': [unavailable] })

		await page.unfollow(2)
		await vi.advanceTimersByTimeAsync(10_000)

		expect(page.server.to('FollowService/Unfollow')).toHaveLength(2)
		expect(page.names()).toEqual(['RADWIMPS', 'ONE OK ROCK', 'Aimer'])
		expect(page.store.followedIds.has(id(3))).toBe(true)
		expect(page.messages()).toEqual([
			'myArtists.unfollowed name=Aimer',
			'myArtists.failedUnfollow name=Aimer',
		])
	})

	// @spec components/infrastructure/fan/web/route/my-artists "Another hype level during the wait"
	it(`@spec ${SPEC} "Another hype level during the wait"`, async () => {
		const page = await open({
			'FollowService/SetHype': [unavailable, ok()],
		})

		await page.pick('away')
		await page.pick('nearby')
		await vi.advanceTimersByTimeAsync(10_000)

		expect(
			page.server.to('FollowService/SetHype').map((call) => call.body.hype),
		).toEqual(['HYPE_TYPE_AWAY', 'HYPE_TYPE_NEARBY'])
		expect(page.sut.artists[0].hype).toBe('nearby')
		expect(page.store.hypeByArtist.get(id(1))).toBe('nearby')
		expect(page.messages()).not.toContain('myArtists.failedHype')
	})

	it('goes back to the saved level, not to a replaced one, when the later pick fails too', async () => {
		const page = await open({ 'FollowService/SetHype': [unavailable] })

		await page.pick('away')
		await page.pick('nearby')
		await vi.advanceTimersByTimeAsync(10_000)

		// Away once, Nearby twice.
		expect(page.server.to('FollowService/SetHype')).toHaveLength(3)
		expect(page.sut.artists[0].hype).toBe('home')
		expect(page.messages()).toEqual(['myArtists.failedHype'])
	})

	/** An answer held back until `save` gives it. */
	const heldAnswer = () => {
		let save = (): void => {}
		const answer = new Promise<Response>((resolve) => {
			save = () => resolve(ok()() as Response)
		})
		return { answer: () => answer, save: () => save() }
	}

	it('sends a later pick after the one on its way, and goes back to that one when it fails', async () => {
		const away = heldAnswer()
		const page = await open({
			'FollowService/SetHype': [away.answer, unavailable],
		})

		await page.pick('away')
		await page.pick('nearby')
		expect(page.server.to('FollowService/SetHype')).toHaveLength(1)
		away.save()
		await vi.advanceTimersByTimeAsync(10_000)

		expect(page.server.to('FollowService/SetHype')).toHaveLength(3)
		expect(page.sut.artists[0].hype).toBe('away')
		expect(page.store.hypeByArtist.get(id(1))).toBe('away')
	})

	it('keeps an artist off the image when the move that replaced the one onto it fails too', async () => {
		const page = await open({ 'FollowService/SetHype': [unavailable] })
		const artist = () => page.sut.artists[0]
		page.sut.onTierMove(artist(), 'excluded')

		page.sut.onTierMove(artist(), 'away')
		await vi.advanceTimersByTimeAsync(0)
		page.sut.onTierMove(artist(), 'nearby')
		await vi.advanceTimersByTimeAsync(10_000)

		expect(artist().hype).toBe('home')
		expect(page.sut.excludedIds).toEqual([id(1)])
	})

	it('keeps off the image again a move made after the fan kept the artist off, though an earlier move is saved', async () => {
		const away = heldAnswer()
		const page = await open({
			'FollowService/SetHype': [away.answer, unavailable],
		})
		const artist = () => page.sut.artists[0]

		page.sut.onTierMove(artist(), 'away')
		page.sut.onTierMove(artist(), 'excluded')
		page.sut.onTierMove(artist(), 'nearby')
		away.save()
		await vi.advanceTimersByTimeAsync(10_000)

		expect(artist().hype).toBe('away')
		expect(page.sut.excludedIds).toEqual([id(1)])
	})

	// @spec components/infrastructure/fan/web/route/my-artists "Artist followed again during the wait"
	it(`@spec ${SPEC} "Artist followed again during the wait"`, async () => {
		const page = await open({
			'FollowService/Unfollow': [unavailable, ok()],
		})

		await page.unfollow(2)
		// What Discovery does when the fan taps the artist.
		const follow = page.store.follow({ id: id(3), name: 'Aimer', mbid: '' })
		await vi.advanceTimersByTimeAsync(0)
		await follow
		await vi.advanceTimersByTimeAsync(10_000)

		expect(page.server.to('FollowService/Unfollow')).toHaveLength(1)
		expect(page.server.to('FollowService/Follow')).toHaveLength(1)
		expect(page.store.followedIds.has(id(3))).toBe(true)
		expect(page.messages()).toEqual(['myArtists.unfollowed name=Aimer'])
	})

	it('shows the saved level when the unfollow that replaced a waiting pick fails', async () => {
		const page = await open({
			'FollowService/SetHype': [unavailable],
			'FollowService/Unfollow': [unavailable],
		})

		await page.pick('away')
		await page.unfollow(0)
		await vi.advanceTimersByTimeAsync(10_000)

		expect(page.server.to('FollowService/SetHype')).toHaveLength(1)
		expect(page.sut.artists[0].hype).toBe('home')
		expect(page.messages()).toEqual([
			'myArtists.unfollowed name=RADWIMPS',
			'myArtists.failedUnfollow name=RADWIMPS',
		])
	})

	it('keeps an artist off the image when the unfollow that replaced the move onto it fails', async () => {
		const page = await open({
			'FollowService/SetHype': [unavailable],
			'FollowService/Unfollow': [unavailable],
		})
		page.sut.onTierMove(page.sut.artists[0], 'excluded')
		page.sut.onTierMove(page.sut.artists[0], 'away')
		await vi.advanceTimersByTimeAsync(0)

		await page.unfollow(0)
		await vi.advanceTimersByTimeAsync(10_000)

		expect(page.sut.artists[0].hype).toBe('home')
		expect(page.sut.excludedIds).toEqual([id(1)])
	})

	it('sends a follow after the unfollow on its way, and no second unfollow', async () => {
		let fail = (): void => {}
		const held = new Promise<Response>((resolve) => {
			fail = () => resolve(unavailable() as Response)
		})
		const page = await open({ 'FollowService/Unfollow': [() => held] })

		await page.unfollow(2)
		const follow = page.store.follow({ id: id(3), name: 'Aimer', mbid: '' })
		await vi.advanceTimersByTimeAsync(0)
		expect(page.server.to('FollowService/Follow')).toHaveLength(0)
		fail()
		await vi.advanceTimersByTimeAsync(10_000)
		await follow

		expect(page.server.to('FollowService/Unfollow')).toHaveLength(1)
		expect(page.server.to('FollowService/Follow')).toHaveLength(1)
		expect(page.store.followedIds.has(id(3))).toBe(true)
	})

	it('keeps the artist followed when the follow that replaced a waiting unfollow fails too', async () => {
		const page = await open({
			'FollowService/Unfollow': [unavailable],
			'FollowService/Follow': [unavailable],
		})

		await page.unfollow(2)
		const follow = page.store.follow({ id: id(3), name: 'Aimer', mbid: '' })
		await vi.advanceTimersByTimeAsync(10_000)

		// The server was never told otherwise, so there is nothing to report.
		await expect(follow).resolves.toBeUndefined()
		expect(page.server.to('FollowService/Unfollow')).toHaveLength(1)
		expect(page.store.followedIds.has(id(3))).toBe(true)
	})

	it('shows the artist as not followed when the follow fails after the unfollow was saved', async () => {
		let save = (): void => {}
		const held = new Promise<Response>((resolve) => {
			save = () => resolve(ok()() as Response)
		})
		const page = await open({
			'FollowService/Unfollow': [() => held],
			'FollowService/Follow': [unavailable],
		})

		await page.unfollow(2)
		const follow = page.store.follow({ id: id(3), name: 'Aimer', mbid: '' })
		const refused = expect(follow).rejects.toThrow()
		save()
		await vi.advanceTimersByTimeAsync(10_000)

		await refused
		expect(page.store.followedIds.has(id(3))).toBe(false)
	})

	it('keeps an unfollowed artist off the follow set when the list was read during the wait', async () => {
		const page = await open({
			'FollowService/Unfollow': [unavailable, ok()],
		})

		await page.unfollow(2)
		// Another screen reads the list, which still holds the artist.
		const read = page.store.listFollowed()
		await vi.advanceTimersByTimeAsync(0)
		await read
		expect(page.store.followedIds.has(id(3))).toBe(true)
		await vi.advanceTimersByTimeAsync(AFTER_THE_WAIT)

		expect(page.store.followedIds.has(id(3))).toBe(false)
	})
})

/**
 * My Artists saving through the real follow store, RPC client and transport, so
 * that the calls counted are the ones that leave the app.
 */
import { I18N } from '@aurelia/i18n'
import { tasksSettled } from '@aurelia/runtime'
import { createFixture } from '@aurelia/testing'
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
import {
	loadTierExcluded,
	saveTierExcluded,
} from '../../src/adapter/storage/tier-excluded-storage'
import { IAppConfig } from '../../src/config/app-config'
import { IAnalyticsService } from '../../src/lib/analytics/analytics-service'
import { IErrorReporter } from '../../src/services/error-reporter'
import {
	type Answer,
	ok,
	stubRpcServer,
	tooMany,
	unavailable,
} from '../helpers/fake-rpc-server'
import { createMockAnalytics } from '../helpers/mock-analytics'
import { createMockAppConfig } from '../helpers/mock-app-config'
import { createMockErrorReporter } from '../helpers/mock-error-reporter'
import { createMockI18n } from '../helpers/mock-i18n'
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
const FOLLOW = 'stories/follow-an-artist'
const HYPE = 'stories/set-hype-for-an-artist'

const id = (n: number) => `0190a000-0000-7000-8000-00000000000${n}`
const followed = (n: number, name: string) => ({
	artist: { id: { value: id(n) }, name: { value: name } },
	hype: 'HYPE_TYPE_HOME',
})
const THREE = [
	followed(1, 'RADWIMPS'),
	followed(2, 'ONE OK ROCK'),
	followed(3, 'Aimer'),
]

/** An answer the test holds back until it gives one. */
function held() {
	const { promise, resolve } = Promise.withResolvers<Response>()
	return {
		answer: () => promise,
		give: async (answer: Answer) => {
			resolve(await answer())
			await settle()
		},
	}
}

/** Lets what is already answered reach the screen; no time passes. */
async function settle() {
	for (let i = 0; i < 3; i++) await vi.advanceTimersByTimeAsync(0)
	await tasksSettled()
}

/** Longer than the longest wait before a read is sent again. */
const LONG_ENOUGH = 10_000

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

	async function open(answers: Record<string, Answer[]>) {
		const server = stubRpcServer({
			'FollowService/List': [ok({ artists: THREE })],
			...answers,
		})
		// Mounted, so that the screen follows the store as it does in the app.
		const { container, component: sut } = createFixture('', MyArtistsRoute, [
			Registration.instance(I18N, createMockI18n()),
			Registration.instance(IAppConfig, createMockAppConfig()),
			Registration.instance(IAnalyticsService, createMockAnalytics()),
			Registration.instance(IErrorReporter, createMockErrorReporter()),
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
				forgetRendered: vi.fn(),
			}),
			Registration.instance(IHapticService, { confirm: vi.fn() }),
			Registration.instance(INotificationPromptService, {
				pushState: async () => 'granted',
			}),
		])
		const snacks: Snack[] = []
		container
			.get(IEventAggregator)
			.subscribe(Snack, (snack: Snack) => snacks.push(snack))
		const load = sut.loadArtists()
		await vi.advanceTimersByTimeAsync(0)
		await load

		/** Removes the artist and lets the Undo message go, which sends it. */
		const remove = (index: number) => {
			sut.unfollowArtist(sut.artists[index])
			snacks.at(-1)?.options?.onDismiss?.()
		}
		const unfollow = async (index: number) => {
			remove(index)
			await vi.advanceTimersByTimeAsync(LONG_ENOUGH)
		}
		return {
			sut,
			server,
			remove,
			unfollow,
			store: container.get(IFollowStore),
			names: () => sut.artists.map((a) => a.artist.name),
			messages: () => snacks.map((s) => s.message),
			details: () => snacks.map((s) => s.detail),
			/** The levels sent to the server, in order. */
			levels: () =>
				server
					.to('FollowService/SetHype')
					.map(({ body }) => String(body.hype).replace('HYPE_TYPE_', '')),
		}
	}

	// @spec components/infrastructure/fan/web/global/app-shell "Hype level on My Artists"
	it(`@spec ${APP_SHELL} "Hype level on My Artists"`, async () => {
		const page = await open({ 'FollowService/SetHype': [unavailable] })

		page.sut.onHypeInput(page.sut.artists[0], 'away')
		await vi.advanceTimersByTimeAsync(LONG_ENOUGH)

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

		expect(page.server.to('FollowService/Unfollow')).toHaveLength(2)
		expect(page.names()).toEqual(['RADWIMPS', 'ONE OK ROCK', 'Aimer'])
		expect(page.store.followedIds.has(id(3))).toBe(true)
		expect(page.messages()).toEqual([
			'myArtists.unfollowed name=Aimer',
			'myArtists.failedUnfollow name=Aimer',
		])
	})

	it(`@spec ${FOLLOW} "List arrives between the two attempts of an unfollow"`, async () => {
		const first = held()
		const second = held()
		const page = await open({
			'FollowService/Unfollow': [first.answer, second.answer],
		})

		page.remove(2)
		await settle()
		await first.give(unavailable)
		expect(page.server.to('FollowService/Unfollow')).toHaveLength(2)
		// Another screen reads the list: the server still has Aimer in it.
		await page.store.listFollowed()
		await settle()

		expect(page.store.followedIds.has(id(3))).toBe(false)
		expect(page.names()).toEqual(['RADWIMPS', 'ONE OK ROCK'])

		await second.give(ok())
		expect(page.store.followedIds.has(id(3))).toBe(false)
		expect(page.names()).toEqual(['RADWIMPS', 'ONE OK ROCK'])
	})

	it(`@spec ${HYPE} "Another level before the second attempt"`, async () => {
		const away = held()
		const page = await open({ 'FollowService/SetHype': [away.answer, ok()] })

		page.sut.onHypeInput(page.sut.artists[0], 'away')
		page.sut.onHypeInput(page.sut.artists[0], 'nearby')
		await settle()
		await away.give(unavailable)

		expect(page.levels()).toEqual(['AWAY', 'NEARBY'])
		expect(page.sut.artists[0].hype).toBe('nearby')
		expect(page.messages()).not.toContain('myArtists.failedHype')
	})

	it(`@spec ${HYPE} "Another level during the second attempt"`, async () => {
		const second = held()
		const page = await open({
			'FollowService/SetHype': [unavailable, second.answer, ok()],
		})

		page.sut.onHypeInput(page.sut.artists[0], 'away')
		await settle()
		page.sut.onHypeInput(page.sut.artists[0], 'nearby')
		await second.give(unavailable)

		expect(page.levels()).toEqual(['AWAY', 'AWAY', 'NEARBY'])
		expect(page.sut.artists[0].hype).toBe('nearby')
		expect(page.messages()).not.toContain('myArtists.failedHype')
	})

	it(`@spec ${HYPE} "Both levels refused"`, async () => {
		const page = await open({ 'FollowService/SetHype': [unavailable] })

		page.sut.onHypeInput(page.sut.artists[0], 'away')
		page.sut.onHypeInput(page.sut.artists[0], 'nearby')
		await vi.advanceTimersByTimeAsync(LONG_ENOUGH)
		await settle()

		expect(page.sut.artists[0].hype).toBe('home')
		expect(
			page.messages().filter((m) => m === 'myArtists.failedHype'),
		).toHaveLength(1)
	})

	it('keeps an artist off the image again when two moves out of there are refused', async () => {
		saveTierExcluded(new Set([id(1)]))
		const page = await open({ 'FollowService/SetHype': [unavailable] })
		page.sut.excludedIds = [id(1)]

		page.sut.onTierMove(page.sut.artists[0], 'away')
		page.sut.onTierMove(page.sut.artists[0], 'nearby')
		expect(page.sut.excludedIds).toEqual([])
		await vi.advanceTimersByTimeAsync(LONG_ENOUGH)
		await settle()

		expect(page.sut.excludedIds).toEqual([id(1)])
		expect([...loadTierExcluded()]).toEqual([id(1)])
	})

	it.each([
		[
			'a Hype change',
			'FollowService/SetHype',
			'myArtists.failedHype',
			(page: Awaited<ReturnType<typeof open>>) =>
				page.sut.onHypeInput(page.sut.artists[0], 'away'),
		],
		[
			'an unfollow',
			'FollowService/Unfollow',
			'myArtists.failedUnfollow',
			(page: Awaited<ReturnType<typeof open>>) => page.remove(2),
		],
	])(
		'sends %s refused for too many calls once and says why',
		async (_, method, what, act) => {
			const page = await open({ [method]: [tooMany] })

			act(page)
			await vi.advanceTimersByTimeAsync(LONG_ENOUGH)
			await settle()

			expect(page.server.to(method)).toHaveLength(1)
			expect(page.messages().at(-1)).toContain(what)
			expect(page.details().at(-1)).toBe('failure.tooMany.title')
			expect(page.sut.artists).toHaveLength(3)
			expect(page.sut.artists[0].hype).toBe('home')
		},
	)
})

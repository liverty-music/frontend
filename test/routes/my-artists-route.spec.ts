import { I18N } from '@aurelia/i18n'
import { createFixture } from '@aurelia/testing'
import { Code, ConnectError } from '@connectrpc/connect'
import { DI, IEventAggregator, Registration } from 'aurelia'
import {
	afterEach,
	beforeEach,
	describe,
	expect,
	it,
	onTestFinished,
	vi,
} from 'vitest'

import { Snack } from '../../shared/ui/snack-bar/snack'
import { artistHue } from '../../src/adapter/view/artist-colors'
import { IAppConfig } from '../../src/config/app-config'
import { IAnalyticsService } from '../../src/lib/analytics/analytics-service'
import { groupByTierRow } from '../../src/routes/my-artists/tier-view/tier-rows'
import { IErrorBoundaryService } from '../../src/services/error-boundary-service'
import { IHomeAreaPromptService } from '../../src/services/home-area-prompt-service'
import { IPromptCoordinator } from '../../src/services/prompt-coordinator'
import { FakeFollowStore } from '../helpers/fake-follow-store'
import { createMockAnalytics } from '../helpers/mock-analytics'
import { createMockAppConfig } from '../helpers/mock-app-config'
import { createMockErrorBoundary } from '../helpers/mock-error-boundary'
import { createMockI18n } from '../helpers/mock-i18n'
import { createMockFollowPlanStore } from '../helpers/mock-rpc-clients'

const mockIFollowStore = DI.createInterface('IFollowStore')
const mockIRouter = DI.createInterface('IRouter')
const mockIOnboardingService = DI.createInterface('IOnboardingService')
const mockIAuthService = DI.createInterface('IAuthService')
const mockIGuideService = DI.createInterface('IGuideService')
const mockIFollowPlanStore = DI.createInterface('IFollowPlanStore')
// Every container of this file resolves this stand-in by default; a test sets
// `card` to the card the service would answer.
const mockPromptCards = {
	card: null as string | null,
	cardFor: vi.fn((_screen: string) => mockPromptCards.card),
	endVisit: vi.fn(),
}
vi.mock('../../src/services/prompt-card-service', () => ({
	IPromptCardService: DI.createInterface('IPromptCardService', (x) =>
		x.instance(mockPromptCards),
	),
}))
vi.mock('../../src/services/follow-plan-store', () => ({
	IFollowPlanStore: mockIFollowPlanStore,
}))
vi.mock('../../src/services/follow-store', () => ({
	IFollowStore: mockIFollowStore,
}))

// The real module (other code imports its IRouterEvents) with IRouter
// swapped; the getter defers the read past this hoisted factory.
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

/** The guide moments, shared by every container of this file. */
const mockGuide = {
	request: vi.fn(),
	acted: vi.fn(),
	dismiss: vi.fn(),
}

// The home decision and save belong to the user store; every container of
// this file resolves this stand-in by default.
const mockUserStore = {
	needsHome: false,
	currentHome: 'JP-13' as string | null,
	saveHome: vi.fn(async (code: string) => {
		mockUserStore.needsHome = false
		mockUserStore.currentHome = code
	}),
}
vi.mock('../../src/services/user-store', () => ({
	IUserStore: DI.createInterface('IUserStore', (x) =>
		x.instance(mockUserStore),
	),
}))

const { forgetTierExcluded } =
	await import('../../src/adapter/storage/tier-excluded-storage')
const { MyArtistsRoute } =
	await import('../../src/routes/my-artists/my-artists-route')
const { INotificationPromptService } =
	await import('../../src/services/notification-prompt-service')

function makeFollowedArtist(
	id: string,
	name: string,
	hype = 'nearby',
	hypeSetBy = 'default',
) {
	return {
		artist: { id, name, mbid: '' },
		hype,
		hypeSetBy,
	}
}

/**
 * The route without its template, mounted so that it follows the store as it
 * does in the app.
 */
function mount(
	registrations: ReturnType<typeof Registration.instance>[],
	i18n = createMockI18n(),
) {
	const { container, component } = createFixture('', MyArtistsRoute, [
		Registration.instance(I18N, i18n),
		Registration.instance(IAppConfig, createMockAppConfig()),
		Registration.instance(IAnalyticsService, createMockAnalytics()),
		Registration.instance(IErrorBoundaryService, createMockErrorBoundary()),
		...registrations,
	])
	// As the snack bar does: a snack can be dismissed, which it reports at once.
	container.get(IEventAggregator).subscribe?.(Snack, (snack: Snack) => {
		snack.handle = { dismiss: () => snack.options?.onDismiss?.() }
	})
	return { container, route: component }
}

describe('MyArtistsRoute', () => {
	let sut: InstanceType<typeof MyArtistsRoute>
	let ea: IEventAggregator
	let mockFollowService: {
		listFollowed: ReturnType<typeof vi.fn>
		unfollow: ReturnType<typeof vi.fn>
		setHype: ReturnType<typeof vi.fn>
		guestFollows: { hypeSetBy: 'default' | 'fan' }[]
	}
	let mockRouter: { load: ReturnType<typeof vi.fn> }
	let onboarding: { followsTierStory: boolean }
	let mockAuth: { isAuthenticated: boolean; signUp: ReturnType<typeof vi.fn> }
	let publishedSnacks: Snack[]
	let homeArea: IHomeAreaPromptService
	let prompts: IPromptCoordinator
	let notificationPrompt: {
		pushState: ReturnType<typeof vi.fn>
		accept: ReturnType<typeof vi.fn>
	}

	beforeEach(() => {
		mockUserStore.needsHome = false
		mockUserStore.currentHome = 'JP-13'
		mockUserStore.saveHome.mockClear()
		mockFollowService = {
			listFollowed: vi
				.fn()
				.mockResolvedValue([
					makeFollowedArtist('id-1', 'RADWIMPS'),
					makeFollowedArtist('id-2', 'ONE OK ROCK'),
					makeFollowedArtist('id-3', 'Aimer'),
				]),
			unfollow: vi.fn().mockResolvedValue(undefined),
			setHype: vi.fn().mockResolvedValue(undefined),
			guestFollows: [],
		}
		mockRouter = { load: vi.fn().mockResolvedValue(undefined) }
		mockAuth = { isAuthenticated: true, signUp: vi.fn() }

		const mockOnboarding = {
			isOnboarding: false,
			isCompleted: true,
			followsTierStory: false,
			finish: vi.fn(),
		}
		onboarding = mockOnboarding

		notificationPrompt = {
			pushState: vi.fn(async () => 'offerable'),
			accept: vi.fn(async () => 'granted'),
		}
		localStorage.clear()

		const mounted = mount([
			Registration.instance(
				mockIFollowStore,
				new FakeFollowStore(mockFollowService as never),
			),
			Registration.instance(mockIFollowPlanStore, createMockFollowPlanStore()),
			Registration.instance(mockIRouter, mockRouter),
			Registration.instance(mockIOnboardingService, mockOnboarding),
			Registration.instance(mockIAuthService, mockAuth),
			Registration.instance(mockIGuideService, mockGuide),
			Registration.instance(INotificationPromptService, notificationPrompt),
		])
		const { container } = mounted
		sut = mounted.route
		ea = container.get(IEventAggregator)
		homeArea = container.get(IHomeAreaPromptService)
		prompts = container.get(IPromptCoordinator)

		// Capture published Snack events
		publishedSnacks = []
		ea.subscribe(Snack, (snack: Snack) => {
			publishedSnacks.push(snack)
		})

		// Mock dialog elements for Top Layer API
		for (const name of [
			'contextMenuDialog',
			'hypeSelectorDialog',
			'hypeExplanationDialog',
		]) {
			const mockDialog = document.createElement('dialog')
			;(mockDialog as any).showModal = vi.fn()
			;(mockDialog as any).close = vi.fn()
			;(sut as any)[name] = mockDialog
		}
	})

	describe('loadArtists', () => {
		it('should fetch and populate followed artists', async () => {
			await sut.loadArtists()

			expect(sut.loadState).toBe('ready')
			expect(sut.artists).toHaveLength(3)
			expect(sut.artists[0].artist.name).toBe('RADWIMPS')
			expect(sut.artists[0].artist.id).toBe('id-1')
			expect(sut.artists[0].hue).toBe(artistHue('RADWIMPS'))
		})

		it('should handle empty response', async () => {
			mockFollowService.listFollowed.mockResolvedValue([])
			await sut.loadArtists()

			expect(sut.artists).toHaveLength(0)
			expect(sut.loadState).toBe('ready')
		})

		it('keeps the prompt when the load fails or another screen has taken over', async () => {
			mockUserStore.needsHome = true
			homeArea.navigated(true)
			mockFollowService.listFollowed.mockRejectedValue(new Error('offline'))

			await sut.loadArtists()
			expect(homeArea.isWanted).toBe(true)

			homeArea.navigated(true)
			mockFollowService.listFollowed.mockResolvedValue([])
			await sut.loadArtists()
			expect(homeArea.isWanted).toBe(true)
			expect(prompts.isHomeAreaPromptOpen).toBe(true)
		})

		it('does not pass a failed read off as an empty list', async () => {
			mockFollowService.listFollowed.mockRejectedValue(
				new Error('Network error'),
			)
			await sut.loadArtists()

			// Not 'ready': an empty list there reads as "follows no artist".
			expect(sut.loadState).toBe('error')
			expect(sut.artists).toHaveLength(0)
		})

		it('offers no edit and no remaining follows after a failed read, and lists the artists after a retry', async () => {
			mockFollowService.listFollowed.mockRejectedValueOnce(new Error('offline'))
			await sut.loadArtists()

			expect(sut.remainingFollows).toBeNull()
			expect((sut as unknown as { canEdit: boolean }).canEdit).toBe(false)

			await sut.loadArtists()

			expect(sut.loadState).toBe('ready')
			expect(sut.artists).toHaveLength(3)
		})

		it('should load artists from guest service for unauthenticated user', async () => {
			mockAuth.isAuthenticated = false
			mockFollowService.listFollowed.mockResolvedValue([
				makeFollowedArtist('g-1', 'Guest Artist', 'watch'),
			])

			await sut.loadArtists()

			expect(sut.loadState).toBe('ready')
			expect(sut.artists).toHaveLength(1)
			expect(sut.artists[0].artist.name).toBe('Guest Artist')
			expect(sut.artists[0].hype).toBe('watch')
			expect(mockFollowService.listFollowed).toHaveBeenCalled()
		})
	})

	describe('loading', () => {
		it('is non-blocking: resolves before the fetch settles, still loading at attach', async () => {
			let resolveFetch: (v: unknown[]) => void = () => {}
			mockFollowService.listFollowed.mockReturnValue(
				new Promise((r) => {
					resolveFetch = r
				}),
			)

			await sut.loading()

			// loading() resolved even though the fetch is still pending, so the
			// view attaches immediately with the spinner visible.
			expect(sut.loadState).toBe('loading')
			expect(sut.artists).toHaveLength(0)

			resolveFetch([makeFollowedArtist('id-1', 'RADWIMPS')])
		})

		// The service decides, as global/prompt-card "One prompt card at the top of the list" states.
		it('shows the card the prompt card service picks for My Artists', () => {
			mockPromptCards.card = 'sign_up'

			expect(sut.promptCard).toBe('sign_up')
			expect(mockPromptCards.cardFor).toHaveBeenCalled()

			mockPromptCards.card = null

			expect(sut.promptCard).toBeNull()
		})

		// @spec components/infrastructure/fan/web/global/app-shell "The first frame shows what is already known"
		it('sets the prelude state before it reads the follows, with the signal created before any await', () => {
			mockPromptCards.card = 'sign_up'
			let atRead: unknown
			mockFollowService.listFollowed.mockImplementation(
				(signal: AbortSignal) => {
					atRead = {
						loadState: sut.loadState,
						view: sut.view,
						promptCard: sut.promptCard,
						signal: signal instanceof AbortSignal,
					}
					return new Promise(() => {})
				},
			)

			// Not awaited: all of it has happened by the time the hook returns,
			// which is before the router attaches the view.
			void sut.loading(undefined, {
				queryParams: new URLSearchParams('view=tier'),
			} as never)

			expect(atRead).toEqual({
				loadState: 'loading',
				view: 'tier',
				promptCard: 'sign_up',
				signal: true,
			})
			expect(sut.loadState).toBe('loading')
		})

		// @spec components/infrastructure/fan/web/global/app-shell "An earlier load answers late"
		it.each([
			[
				'answers',
				(first: PromiseWithResolvers<unknown[]>) =>
					first.resolve([makeFollowedArtist('old', 'Old')]),
			],
			[
				'fails as canceled',
				(first: PromiseWithResolvers<unknown[]>) =>
					first.reject(new ConnectError('canceled', Code.Canceled)),
			],
		])(
			'aborts the earlier read, and keeps loading when it %s late',
			async (_name, settleFirst) => {
				const first = Promise.withResolvers<unknown[]>()
				const second = Promise.withResolvers<unknown[]>()
				mockFollowService.listFollowed
					.mockReturnValueOnce(first.promise)
					.mockReturnValueOnce(second.promise)

				const earlier = sut.loadArtists()
				const later = sut.loadArtists()

				const signals = mockFollowService.listFollowed.mock.calls.map(
					([signal]) => signal as AbortSignal,
				)
				expect(signals.map((s) => s.aborted)).toEqual([true, false])

				settleFirst(first)
				await earlier

				// The skeleton stays, whatever the store holds by now.
				expect(sut.loadState).toBe('loading')

				second.resolve([makeFollowedArtist('new', 'New')])
				await later

				expect(sut.artists.map((a) => a.artist.id)).toEqual(['new'])
				expect(sut.loadState).toBe('ready')
			},
		)
	})

	const SPEC = 'components/infrastructure/fan/web/route/my-artists'
	const tierAddress = { queryParams: new URLSearchParams('view=tier') } as never

	/** Open the screen and wait for its follows. */
	async function open(address = tierAddress): Promise<void> {
		await sut.loading(undefined, address)
		await vi.waitFor(() => expect(sut.loadState).toBe('ready'))
		// The preload of the Tier view, which the swap tile waits for.
		await vi.waitFor(() => expect(sut.tierViewComponent).toBeTruthy())
	}

	/** The artists in the Tier view's level rows, which the image shows. */
	const names = () =>
		Object.entries(
			groupByTierRow(
				sut.artists,
				(a) => a.artist.id,
				(a) => a.hype,
				new Set(sut.excludedIds),
			),
		)
			.flatMap(([row, list]) => (row === 'excluded' ? [] : list))
			.map((a) => a.artist.name)

	describe("the Tier view's guide moment", () => {
		beforeEach(() => {
			mockGuide.request.mockClear()
			mockGuide.acted.mockClear()
			mockGuide.dismiss.mockClear()
		})

		it(`@spec ${SPEC} "First visit to the Tier view"`, async () => {
			mockAuth.isAuthenticated = false
			await open()

			expect(mockGuide.request).toHaveBeenCalledWith('myArtists.tier')
			expect(sut.tierGuideId).toBe('id-1')

			sut.onTierMove(sut.artists[0], 'away')
			expect(mockGuide.acted).toHaveBeenCalledWith('myArtists.tier')
		})

		it(`@spec ${SPEC} "Sharing without moving"`, async () => {
			mockAuth.isAuthenticated = false
			await open()
			sut.attached()
			const moment = (shown: boolean) =>
				(
					sut as unknown as { tierMomentChanged(shown: boolean): void }
				).tierMomentChanged(shown)

			// The moment puts the view in edit mode.
			moment(true)
			expect(sut.editing).toBe(true)

			// Done ends the moment and edit mode together.
			mockGuide.dismiss.mockClear()
			sut.toggleEditing()
			expect(mockGuide.dismiss).toHaveBeenCalledWith(
				'myArtists.tier',
				'other_tap',
			)
			await vi.waitFor(() => expect(sut.editing).toBe(false))
			sut.detaching()
		})

		it('Done ends edit mode once even when ending the moment ends it too', async () => {
			await open()
			sut.attached()
			const moment = (shown: boolean) =>
				(
					sut as unknown as { tierMomentChanged(shown: boolean): void }
				).tierMomentChanged(shown)
			moment(true)
			// The watcher runs as soon as the moment ends.
			mockGuide.dismiss.mockImplementationOnce(() => moment(false))

			sut.toggleEditing()

			await vi.waitFor(() => expect(sut.editing).toBe(false))
			sut.detaching()
		})

		it('ends the edit mode it opened when the moment ends, not one the fan opened', async () => {
			await open()
			sut.attached()
			const moment = (shown: boolean) =>
				(
					sut as unknown as { tierMomentChanged(shown: boolean): void }
				).tierMomentChanged(shown)

			moment(true)
			moment(false)
			expect(sut.editing).toBe(false)

			sut.editing = true
			moment(true)
			moment(false)
			expect(sut.editing).toBe(true)
			sut.detaching()
		})

		it(`@spec ${SPEC} "A fan who set a level before"`, async () => {
			mockFollowService.listFollowed.mockResolvedValue([
				makeFollowedArtist('id-1', 'RADWIMPS'),
				makeFollowedArtist('id-2', 'ヨルシカ', 'nearby', 'fan'),
			])
			await open()

			expect(mockGuide.request).not.toHaveBeenCalled()
		})

		it('asks nothing for a guest who chose a level, even the default', async () => {
			mockAuth.isAuthenticated = false
			mockFollowService.guestFollows = [{ hypeSetBy: 'fan' }]
			await open()

			expect(mockGuide.request).not.toHaveBeenCalled()
		})

		it('asks nothing on the list view or with no followed artist, and ends on leaving', async () => {
			await open({ queryParams: new URLSearchParams() } as never)
			mockFollowService.listFollowed.mockResolvedValue([])
			await open()
			expect(mockGuide.request).not.toHaveBeenCalled()

			sut.detaching()
			expect(mockGuide.dismiss).toHaveBeenCalledWith(
				'myArtists.tier',
				'route_leave',
			)
		})
	})

	describe('the list and Tier views', () => {
		it(`@spec ${SPEC} "Switching views"`, async () => {
			await open({ queryParams: new URLSearchParams() } as never)
			const length = history.length

			sut.switchView()

			expect(sut.view).toBe('tier')
			expect(location.pathname + location.search).toBe('/my-artists?view=tier')
			expect(history.length).toBe(length)
		})

		it(`@spec ${SPEC} "The last view is remembered"`, async () => {
			await open({ queryParams: new URLSearchParams() } as never)
			sut.switchView()

			await open({ queryParams: new URLSearchParams() } as never)

			expect(sut.view).toBe('tier')
		})

		// @spec components/infrastructure/fan/web/route/my-artists "The device keeps nothing"
		it('opens on the list view when the storage cannot be read', async () => {
			const read = vi
				.spyOn(Storage.prototype, 'getItem')
				.mockImplementation(() => {
					throw new Error('blocked')
				})
			await open({ queryParams: new URLSearchParams() } as never)

			expect(sut.view).toBe('list')
			read.mockRestore()
		})

		it(`@spec ${SPEC} "Link to the Tier view"`, async () => {
			await open()

			expect(sut.view).toBe('tier')
		})

		it(`@spec ${SPEC} "Entering edit mode on the Tier view"`, async () => {
			await open()
			sut.attached()
			const edit = () =>
				(sut as any).buildMenuActions().find((a: any) => a.id === 'edit')

			edit().invoke()
			await vi.waitFor(() => expect(sut.editing).toBe(true))

			expect(sut.view).toBe('tier')
			sut.detaching()
		})

		it(`@spec ${SPEC} "Leaving edit mode"`, async () => {
			await open()
			sut.attached()
			sut.editing = true

			sut.toggleEditing()

			await vi.waitFor(() => expect(sut.editing).toBe(false))
			expect(sut.view).toBe('tier')
			sut.detaching()
		})

		it(`@spec ${SPEC} "Edit mode is not kept"`, async () => {
			await open()
			sut.attached()
			sut.editing = true

			sut.detaching()

			expect(sut.editing).toBe(false)
		})

		it('stays on the list when the Tier view cannot be loaded', async () => {
			vi.doMock('../../src/routes/my-artists/tier-view/tier-view', () => {
				throw new Error('offline')
			})
			onTestFinished(() => {
				vi.doUnmock('../../src/routes/my-artists/tier-view/tier-view')
			})
			await sut.loading(undefined, {
				queryParams: new URLSearchParams(),
			} as never)
			await vi.waitFor(() => expect(sut.loadState).toBe('ready'))

			sut.switchView()

			await vi.waitFor(() => expect(publishedSnacks).toHaveLength(1))
			expect(sut.view).toBe('list')
			expect(localStorage.getItem('my-artists.view')).not.toBe('tier')
		})

		it('does not turn over while the fan is editing', async () => {
			// The Tier view is still on its way when the fan starts editing.
			const arrival = Promise.withResolvers<void>()
			vi.doMock('../../src/routes/my-artists/tier-view/tier-view', async () => {
				await arrival.promise
				return { TierView: class {} }
			})
			onTestFinished(() => {
				vi.doUnmock('../../src/routes/my-artists/tier-view/tier-view')
			})
			await sut.loading(undefined, {
				queryParams: new URLSearchParams(),
			} as never)
			await vi.waitFor(() => expect(sut.loadState).toBe('ready'))
			expect(sut.tierViewComponent).toBeFalsy()

			sut.switchView()
			;(sut as unknown as { startEditing(): void }).startEditing()
			arrival.resolve()
			await vi.waitFor(() => expect(sut.tierViewComponent).toBeTruthy())
			await new Promise((done) => setTimeout(done))

			expect(sut.editing).toBe(true)
			expect(sut.view).toBe('list')
		})
	})

	describe('the tier list story', () => {
		const STORY = 'stories/recommend-liverty-music-to-a-friend'

		/** The Tier view's share ends with `outcome`. */
		const share = (outcome: 'completed' | 'cancelled') =>
			sut.onTierShared({
				outcome,
				artistCount: 1,
				excludedCount: 0,
				hasDisplayName: true,
			})

		beforeEach(async () => {
			await open({ queryParams: new URLSearchParams('view=tier') } as never)
		})

		it(`@spec ${STORY} "The friend makes a tier list first"`, () => {
			onboarding.followsTierStory = true

			share('completed')

			// The share ends where the friend made the list; the Timetable is
			// one tap away on the bottom navigation.
			expect(mockRouter.load).not.toHaveBeenCalled()
		})

		it('stays on the Tier view after a download on that story', () => {
			onboarding.followsTierStory = true

			sut.onTierShared({
				outcome: 'downloaded',
				artistCount: 1,
				excludedCount: 0,
				hasDisplayName: true,
			})

			expect(mockRouter.load).not.toHaveBeenCalled()
		})

		it(`@spec ${STORY} "The friend leaves the share"`, () => {
			onboarding.followsTierStory = true

			share('cancelled')

			expect(mockRouter.load).not.toHaveBeenCalled()
		})

		it('stays on the Tier view after a share outside that story', () => {
			share('completed')

			expect(mockRouter.load).not.toHaveBeenCalled()
		})
	})

	describe('a guest who has just followed', () => {
		beforeEach(async () => {
			mockAuth.isAuthenticated = false
			mockFollowService.listFollowed.mockResolvedValue(
				['a', 'b', 'c', 'd', 'e', 'f'].map((id) =>
					makeFollowedArtist(id, id.toUpperCase(), 'nearby'),
				),
			)
			await open({ queryParams: new URLSearchParams('view=tier') } as never)
		})

		it(`@spec ${SPEC} "Right after following"`, () => {
			expect(sut.artists.map((a) => a.hype)).toEqual(Array(6).fill('nearby'))
		})
	})

	describe('moves in the Tier view', () => {
		const artist = (name: string) => {
			const found = sut.artists.find((a) => a.artist.name === name)
			if (!found) throw new Error(name)
			return found
		}

		beforeEach(async () => {
			mockFollowService.listFollowed.mockResolvedValue([
				makeFollowedArtist('id-1', 'Vaundy', 'away'),
				makeFollowedArtist('id-2', 'King Gnu', 'nearby'),
				makeFollowedArtist('id-3', 'sumika', 'home'),
				makeFollowedArtist('id-4', 'Ado', 'watch'),
			])
			await open()
		})

		it(`@spec ${SPEC} "Rows follow the hype levels"`, () => {
			expect(names()).toEqual(['Vaundy', 'King Gnu', 'sumika'])
		})

		it('leaves the Watch artist and the one kept off out of the image', () => {
			mockAuth.isAuthenticated = false
			sut.onTierMove(artist('sumika'), 'excluded')

			// Neither the Watch artist nor the one kept off is on the image.
			expect(names()).toEqual(['Vaundy', 'King Gnu'])
		})

		it(`@spec ${SPEC} "Move to AWAY by tapping"`, async () => {
			mockAuth.isAuthenticated = false
			sut.onTierMove(artist('King Gnu'), 'away')

			expect(artist('King Gnu').hype).toBe('away')
			expect(mockFollowService.setHype).toHaveBeenCalledWith('id-2', 'away')
			expect(publishedSnacks).toHaveLength(0)
		})

		it(`@spec ${SPEC} "Keep an artist off the image"`, () => {
			sut.onTierMove(artist('King Gnu'), 'excluded')

			expect(artist('King Gnu').hype).toBe('nearby')
			expect(names()).toEqual(['Vaundy', 'sumika'])
			expect(mockFollowService.setHype).not.toHaveBeenCalled()
			expect(localStorage.getItem('my-artists.tierExcluded')).toBe('["id-2"]')
		})

		it('keeps an unfollowed artist forgotten after a later move', () => {
			sut.onTierMove(artist('Vaundy'), 'excluded')
			// What FollowStore does once the unfollow is saved.
			forgetTierExcluded('id-1')

			sut.onTierMove(artist('King Gnu'), 'excluded')

			expect(localStorage.getItem('my-artists.tierExcluded')).toBe('["id-2"]')
		})

		it(`@spec ${SPEC} "Bring a Watch artist onto the image"`, () => {
			sut.onTierMove(artist('Ado'), 'home')

			expect(artist('Ado').hype).toBe('home')
			expect(names()).toContain('Ado')
		})

		it(`@spec ${SPEC} "Save fails"`, async () => {
			sut.onTierMove(artist('King Gnu'), 'excluded')
			mockFollowService.setHype.mockRejectedValue(new Error('down'))

			sut.onTierMove(artist('King Gnu'), 'away')

			await vi.waitFor(() => expect(publishedSnacks).toHaveLength(1))
			expect(artist('King Gnu').hype).toBe('nearby')
			expect(sut.excludedIds).toEqual(['id-2'])
		})
	})

	describe('remove button (edit mode)', () => {
		beforeEach(async () => {
			await sut.loadArtists()
		})

		it('should unfollow and publish undo snack', () => {
			sut.unfollowArtist(sut.artists[0])

			expect(sut.artists).toHaveLength(2)
			expect(publishedSnacks).toHaveLength(1)
			expect(publishedSnacks[0].action).toBeDefined()
			expect(publishedSnacks[0].action?.label).toBe('myArtists.undo')
		})

		it('should not unfollow during onboarding (onboarding block)', async () => {
			const mockOnboarding = {
				currentStep: 'my-artists',
				isOnboarding: true,
				setStep: vi.fn(),
				activateSpotlight: vi.fn(),
				deactivateSpotlight: vi.fn(),
			}
			const { route: onboardingSut } = mount([
				Registration.instance(
					mockIFollowStore,
					new FakeFollowStore(mockFollowService as never),
				),
				Registration.instance(
					mockIFollowPlanStore,
					createMockFollowPlanStore(),
				),
				Registration.instance(mockIRouter, mockRouter),
				Registration.instance(mockIOnboardingService, mockOnboarding),
				Registration.instance(mockIAuthService, mockAuth),
				Registration.instance(mockIGuideService, mockGuide),
			])
			await onboardingSut.loadArtists()

			onboardingSut.unfollowArtist(onboardingSut.artists[0])

			expect(onboardingSut.artists).toHaveLength(3)
		})
	})

	describe('editing mode', () => {
		beforeEach(async () => {
			await sut.loadArtists()
		})

		// Each edit is one View Transition, as route/my-artists "Edit mode and the
		// list's edits are animated" states; the stories check what moves.
		describe('where the browser has View Transitions', () => {
			const original = document.startViewTransition
			let started: number

			beforeEach(() => {
				started = 0
				Object.assign(document, {
					startViewTransition: (change: () => void) => {
						started++
						// The edit is not made until the old frame is captured.
						expect(document.documentElement.classList).toContain(
							'vt-suppress-root',
						)
						change()
						return {
							ready: Promise.resolve(),
							finished: Promise.resolve(),
							updateCallbackDone: Promise.resolve(),
						}
					},
				})
			})

			afterEach(() => {
				Object.assign(document, { startViewTransition: original })
				document.documentElement.classList.remove('vt-suppress-root')
			})

			it('runs edit mode on and off, a removal and its undo each in one', () => {
				sut.toggleEditing()
				expect(sut.editing).toBe(true)
				expect(started).toBe(1)

				const artist = sut.artists[0]
				sut.unfollowArtist(artist)
				expect(started).toBe(2)
				expect(sut.artists).not.toContain(artist)

				publishedSnacks[0].action?.callback()
				expect(started).toBe(3)
				expect(sut.artists[0]).toBe(artist)

				sut.toggleEditing()
				expect(sut.editing).toBe(false)
				expect(started).toBe(4)
			})
		})

		it('toggleEditing enters and leaves edit mode', () => {
			expect(sut.editing).toBe(false)

			sut.toggleEditing()
			expect(sut.editing).toBe(true)

			sut.toggleEditing()
			expect(sut.editing).toBe(false)
		})

		// @spec components/infrastructure/fan/web/route/my-artists "Edit mode is not persisted across navigation"
		it('edit mode is not persisted across navigation: loading() resets to false', async () => {
			sut.editing = true
			await sut.loading()
			expect(sut.editing).toBe(false)
		})

		// @spec components/infrastructure/fan/web/route/my-artists "Edit mode exits when the last artist is removed"
		it('auto-exits edit mode when the last artist is removed', () => {
			sut.editing = true
			// Remove all artists one by one
			for (let i = sut.artists.length - 1; i >= 0; i--) {
				sut.unfollowArtist(sut.artists[i])
			}
			expect(sut.artists).toHaveLength(0)
			expect(sut.editing).toBe(false)
		})

		it('removes artist and triggers undo snack in edit mode (remove-unfollow path)', () => {
			sut.editing = true
			const artist = sut.artists[0]

			sut.unfollowArtist(artist)

			expect(sut.artists).toHaveLength(2)
			expect(publishedSnacks).toHaveLength(1)
		})

		it('undo restores artist removed via edit mode', () => {
			sut.editing = true
			const artist = sut.artists[1]
			sut.unfollowArtist(artist)

			expect(sut.artists).toHaveLength(2)

			publishedSnacks[0].action?.callback()

			expect(sut.artists).toHaveLength(3)
			expect(sut.artists[1].artist.name).toBe('ONE OK ROCK')
		})

		it('undo after auto-exit restores editing=true so remove buttons reappear', () => {
			// Reproduce the bug: last artist removed → editing auto-exits → undo
			sut.editing = true
			// Remove down to 1 artist first
			sut.unfollowArtist(sut.artists[2])
			sut.unfollowArtist(sut.artists[1])
			expect(sut.artists).toHaveLength(1)
			expect(sut.editing).toBe(true)

			// Remove the last artist — editing must auto-exit
			sut.unfollowArtist(sut.artists[0])
			expect(sut.artists).toHaveLength(0)
			expect(sut.editing).toBe(false)

			// Undo — editing must be restored
			publishedSnacks[publishedSnacks.length - 1].action?.callback()

			expect(sut.artists).toHaveLength(1)
			expect(sut.editing).toBe(true)
		})

		it('detaching resets editing to false', async () => {
			sut.editing = true
			sut.detaching()
			expect(sut.editing).toBe(false)
		})
	})

	describe('undo', () => {
		beforeEach(async () => {
			vi.useFakeTimers()
			await sut.loadArtists()
		})

		afterEach(() => {
			vi.useRealTimers()
		})

		it('should re-insert artist at original position', () => {
			const artist = sut.artists[1]
			sut.unfollowArtist(artist)

			expect(sut.artists).toHaveLength(2)
			expect(sut.artists[1].artist.name).toBe('Aimer')

			publishedSnacks[0].action?.callback()

			expect(sut.artists).toHaveLength(3)
			expect(sut.artists[1].artist.name).toBe('ONE OK ROCK')
		})

		it('should commit unfollow RPC when snack is dismissed', async () => {
			sut.unfollowArtist(sut.artists[0])

			publishedSnacks[0].options?.onDismiss?.()
			await vi.runAllTimersAsync()

			expect(mockFollowService.unfollow).toHaveBeenCalledWith('id-1')
		})

		it('should not call RPC when undo is pressed before dismiss', async () => {
			sut.unfollowArtist(sut.artists[0])

			publishedSnacks[0].action?.callback()
			publishedSnacks[0].options?.onDismiss?.()
			await vi.runAllTimersAsync()

			expect(mockFollowService.unfollow).not.toHaveBeenCalled()
		})
	})

	describe('detaching', () => {
		// @spec components/infrastructure/fan/web/global/error-banner "Leaving the tab aborts the request"
		it('cancels the read without an error when the fan leaves first', async () => {
			const logged = vi.spyOn(
				(sut as unknown as { logger: { error: () => void } }).logger,
				'error',
			)
			let signal: AbortSignal | undefined
			mockFollowService.listFollowed.mockImplementation((s: AbortSignal) => {
				signal = s
				return new Promise((_, reject) => {
					s.addEventListener('abort', () => reject(s.reason))
				})
			})
			const read = sut.loadArtists()

			sut.detaching()
			await read

			expect(signal?.aborted).toBe(true)
			expect(logged).not.toHaveBeenCalled()
			expect(sut.loadState).not.toBe('error')
		})

		it('should clean up timers and abort controller', async () => {
			await sut.loadArtists()
			sut.detaching()
			// No errors thrown, cleanup completed
			expect(sut.loadState).toBe('ready')
		})
	})

	describe('onHypeInput', () => {
		// #444 regression: hype editing is fully decoupled from onboarding. A
		// guest still in onboarding can change hype repeatedly; every change
		// applies and persists, and onboarding state is never mutated or used to
		// revert the change.
		describe('guest during onboarding (#444)', () => {
			let onboardingSut: InstanceType<typeof MyArtistsRoute>
			let onboardingOnboarding: {
				isOnboarding: boolean
				finish: ReturnType<typeof vi.fn>
			}

			beforeEach(async () => {
				mockAuth.isAuthenticated = false
				onboardingOnboarding = {
					isOnboarding: true,
					finish: vi.fn(),
				}

				const mounted = mount([
					Registration.instance(
						mockIFollowStore,
						new FakeFollowStore(mockFollowService as never),
					),
					Registration.instance(
						mockIFollowPlanStore,
						createMockFollowPlanStore(),
					),
					Registration.instance(mockIRouter, mockRouter),
					Registration.instance(mockIOnboardingService, onboardingOnboarding),
					Registration.instance(mockIAuthService, mockAuth),
					Registration.instance(mockIGuideService, mockGuide),
					Registration.instance(IEventAggregator, { publish: vi.fn() }),
					Registration.instance(INotificationPromptService, notificationPrompt),
				])
				onboardingSut = mounted.route
				await onboardingSut.loadArtists()
			})

			it('applies and persists a hype change without mutating onboarding state', () => {
				const artist = onboardingSut.artists[0]

				onboardingSut.onHypeInput(artist, 'away')

				expect(artist.hype).toBe('away')
				expect(mockFollowService.setHype).toHaveBeenCalledWith('id-1', 'away')
				expect(onboardingOnboarding.finish).not.toHaveBeenCalled()
				expect(mockRouter.load).not.toHaveBeenCalled()
			})

			// @spec components/infrastructure/fan/web/route/my-artists "A guest changes a level again"
			it('applies every repeated hype change and never reverts (the #444 bug)', () => {
				const artist = onboardingSut.artists[0]

				onboardingSut.onHypeInput(artist, 'home')
				expect(artist.hype).toBe('home')
				expect(mockFollowService.setHype).toHaveBeenLastCalledWith(
					'id-1',
					'home',
				)

				onboardingSut.onHypeInput(artist, 'nearby')
				expect(artist.hype).toBe('nearby')
				expect(mockFollowService.setHype).toHaveBeenLastCalledWith(
					'id-1',
					'nearby',
				)

				onboardingSut.onHypeInput(artist, 'away')
				expect(artist.hype).toBe('away')
				expect(mockFollowService.setHype).toHaveBeenLastCalledWith(
					'id-1',
					'away',
				)

				// Another artist's change applies as well.
				const other = onboardingSut.artists[1]
				onboardingSut.onHypeInput(other, 'watch')
				expect(other.hype).toBe('watch')
				expect(artist.hype).toBe('away')

				expect(mockFollowService.setHype).toHaveBeenCalledTimes(4)
				expect(onboardingOnboarding.finish).not.toHaveBeenCalled()
			})
		})

		describe('unauthenticated user', () => {
			beforeEach(async () => {
				mockAuth.isAuthenticated = false
				await sut.loadArtists()
			})

			// @spec components/infrastructure/fan/web/route/my-artists "A guest changes a level after onboarding"
			it('should accept hype change and persist via the follow service (guest routing is internal)', async () => {
				const artist = sut.artists[0]

				sut.onHypeInput(artist, 'away')
				await Promise.resolve()

				expect(notificationPrompt.accept).not.toHaveBeenCalled()

				expect(artist.hype).toBe('away')
				// The follow service facade now resolves guest vs authed internally:
				// for a guest it persists to the localStorage-backed queue (no RPC)
				// rather than the route branching on auth state.
				expect(mockFollowService.setHype).toHaveBeenCalledWith('id-1', 'away')
			})

			it('routes the hype change through the follow service facade', () => {
				const artist = sut.artists[0]

				sut.onHypeInput(artist, 'away')

				expect(mockFollowService.setHype).toHaveBeenCalledOnce()
			})
		})

		describe('authenticated user', () => {
			beforeEach(async () => {
				mockAuth.isAuthenticated = true
				await sut.loadArtists()
			})

			it('should accept hype change and call setHype RPC', () => {
				const artist = sut.artists[0]

				sut.onHypeInput(artist, 'away')

				expect(artist.hype).toBe('away')
				expect(mockFollowService.setHype).toHaveBeenCalledWith('id-1', 'away')
			})

			// @spec components/infrastructure/fan/web/route/my-artists "Save fails"
			it('should revert hype on RPC failure after retry, with no hype snack', async () => {
				mockFollowService.setHype.mockRejectedValue(new Error('fail'))
				const artist = sut.artists[0]
				const originalHype = artist.hype

				sut.onHypeInput(artist, 'away')

				await vi.waitFor(() => {
					expect(mockFollowService.setHype).toHaveBeenCalledTimes(2)
					expect(publishedSnacks.map((s) => s.message)).toContain(
						'myArtists.failedHype',
					)
				})
				expect(artist.hype).toBe(originalHype)
				expect(publishedSnacks.map((s) => s.message)).toEqual([
					'myArtists.failedHype',
				])
			})

			it('should no-op when hype has not changed', () => {
				const artist = sut.artists[0]

				sut.onHypeInput(artist, artist.hype as 'nearby')

				expect(mockFollowService.setHype).not.toHaveBeenCalled()
			})
		})
	})

	describe('hype snack', () => {
		let route: InstanceType<typeof MyArtistsRoute>
		let snacks: Snack[]

		/** The visible snack texts: a snack with a replaceKey replaces its own. */
		const texts = () => snacks.map((snack) => snack.message)

		/** Let the route read the push state and publish its snack. */
		const settle = () =>
			vi.waitFor(() => expect(notificationPrompt.pushState).toHaveBeenCalled())

		beforeEach(async () => {
			const { createCatalogI18n } = await import('../helpers/catalog-i18n')
			const mounted = mount(
				[
					Registration.instance(
						mockIFollowStore,
						new FakeFollowStore(mockFollowService as never),
					),
					Registration.instance(
						mockIFollowPlanStore,
						createMockFollowPlanStore(),
					),
					Registration.instance(mockIRouter, mockRouter),
					Registration.instance(mockIOnboardingService, {
						isOnboarding: false,
						isCompleted: true,
						finish: vi.fn(),
					}),
					Registration.instance(mockIAuthService, mockAuth),
					Registration.instance(mockIGuideService, mockGuide),
					Registration.instance(INotificationPromptService, notificationPrompt),
				],
				// The words the fan reads, from the real catalog.
				createCatalogI18n(),
			)
			route = mounted.route
			snacks = []
			mounted.container
				.get(IEventAggregator)
				.subscribe(Snack, (snack: Snack) => snacks.push(snack))
			mockFollowService.listFollowed.mockResolvedValue([
				makeFollowedArtist('id-1', 'ヨルシカ', 'watch'),
				makeFollowedArtist('id-2', 'YOASOBI', 'watch'),
				makeFollowedArtist('id-3', 'Vaundy', 'watch'),
				makeFollowedArtist('id-4', 'King Gnu', 'nearby'),
			])
			mockAuth.isAuthenticated = true
			await route.loadArtists()
		})

		const artist = (name: string) => {
			const found = route.artists.find((a) => a.artist.name === name)
			if (!found) throw new Error(name)
			return found
		}

		// @spec components/infrastructure/fan/web/route/my-artists "First pick of Away with push on"
		it('says where new concerts are pushed the first time a level is picked with push on', async () => {
			notificationPrompt.pushState.mockResolvedValue('on')

			route.onHypeInput(artist('ヨルシカ'), 'away')
			await vi.waitFor(() => expect(snacks).toHaveLength(1))

			expect(texts()).toEqual([
				'ヨルシカの全ての新着ライブをプッシュ通知します🔔',
			])
			expect(snacks[0].action).toBeUndefined()
			expect(snacks[0].options?.replaceKey).toBe('hype:id-1')
		})

		// @spec components/infrastructure/fan/web/route/my-artists "Second pick of the same level"
		// @spec components/infrastructure/fan/web/global/notification-prompt "Permission already granted"
		it('shows no snack for a later pick of the same level with push on', async () => {
			notificationPrompt.pushState.mockResolvedValue('on')
			route.onHypeInput(artist('ヨルシカ'), 'away')
			await vi.waitFor(() => expect(snacks).toHaveLength(1))

			route.onHypeInput(artist('YOASOBI'), 'away')
			await vi.waitFor(() =>
				expect(mockFollowService.setHype).toHaveBeenCalledWith('id-2', 'away'),
			)
			await vi.waitFor(() =>
				expect(notificationPrompt.pushState).toHaveBeenCalledTimes(2),
			)
			await Promise.resolve()

			expect(artist('YOASOBI').hype).toBe('away')
			expect(snacks).toHaveLength(1)
		})

		// @spec components/infrastructure/fan/web/route/my-artists "Nearby with push off"
		// @spec components/infrastructure/fan/web/global/notification-prompt "Offer after a hype change"
		// @spec components/infrastructure/fan/web/global/notification-prompt "Every hype change with push off"
		it('offers push on every change while push is off', async () => {
			route.onHypeInput(artist('Vaundy'), 'nearby')
			await vi.waitFor(() => expect(snacks).toHaveLength(1))
			route.onHypeInput(artist('Vaundy'), 'home')
			route.onHypeInput(artist('Vaundy'), 'nearby')
			await vi.waitFor(() => expect(snacks).toHaveLength(3))

			expect(snacks[2].message).toBe(
				'Vaundyの東京周辺の新着ライブをプッシュ通知で受け取ろう🔔',
			)
			expect(snacks[2].action?.label).toBe('オンにする')
		})

		it('asks the browser at once when the fan presses the offer', async () => {
			route.onHypeInput(artist('Vaundy'), 'nearby')
			await vi.waitFor(() => expect(snacks).toHaveLength(1))

			snacks[0].action?.callback()

			// Synchronously inside the press, so the browser prompt follows it.
			expect(notificationPrompt.accept).toHaveBeenCalledWith({
				source: 'notification_prompt',
			})
		})

		// @spec components/infrastructure/fan/web/global/notification-prompt "Permission blocked"
		// @spec components/infrastructure/fan/web/global/notification-prompt "iOS Safari without the app on the home screen"
		it('links to Settings instead of an offer where push cannot be turned on here', async () => {
			notificationPrompt.pushState.mockResolvedValue('settings')

			route.onHypeInput(artist('Vaundy'), 'away')
			await vi.waitFor(() => expect(snacks).toHaveLength(1))

			expect(snacks[0].action?.label).toBe('設定')
			snacks[0].action?.callback()
			expect(mockRouter.load).toHaveBeenCalledWith('settings')
			expect(notificationPrompt.accept).not.toHaveBeenCalled()
		})

		// @spec components/infrastructure/fan/web/route/my-artists "Watch for the first time"
		it('says Watch pushes nothing the first time Watch is picked with push on', async () => {
			notificationPrompt.pushState.mockResolvedValue('on')

			route.onHypeInput(artist('King Gnu'), 'watch')
			await vi.waitFor(() => expect(snacks).toHaveLength(1))

			expect(texts()).toEqual(['King Gnuの新着ライブはプッシュ通知しません'])
		})

		it('shows no snack for Watch while push is off', async () => {
			route.onHypeInput(artist('King Gnu'), 'watch')
			await settle()
			await Promise.resolve()

			expect(snacks).toHaveLength(0)
		})

		// @spec components/infrastructure/fan/web/route/my-artists "Guest picks Home"
		// @spec components/infrastructure/fan/web/global/notification-prompt "Guest"
		// @spec components/infrastructure/fan/web/route/my-artists "A guest changes a level after onboarding"
		it('shows a guest no hype snack', () => {
			mockAuth.isAuthenticated = false

			route.onHypeInput(artist('ヨルシカ'), 'home')
			route.onHypeInput(artist('King Gnu'), 'watch')

			expect(artist('ヨルシカ').hype).toBe('home')
			expect(snacks).toHaveLength(0)
			expect(mockAuth.signUp).not.toHaveBeenCalled()
		})

		// @spec components/infrastructure/fan/web/route/my-artists "No home area"
		it('names the HOME area for a fan who has not chosen one', async () => {
			const chosen = mockUserStore.currentHome
			mockUserStore.currentHome = undefined as never
			onTestFinished(() => {
				mockUserStore.currentHome = chosen
			})

			route.onHypeInput(artist('ヨルシカ'), 'home')
			await vi.waitFor(() => expect(snacks).toHaveLength(1))

			expect(texts()).toEqual([
				'ヨルシカのHOMEエリアの新着ライブをプッシュ通知で受け取ろう🔔',
			])
			expect(snacks[0].action).toBeDefined()
		})

		// @spec components/infrastructure/fan/web/global/page-help "Hype snack flags cleared at sign-up"
		it('shows the snack for a level again once sign-up cleared the onboarding flags', async () => {
			const { saveHypeSnackSeen, clearOnboardingSeenFlags } =
				await import('../../src/adapter/storage/onboarding-storage')
			notificationPrompt.pushState.mockResolvedValue('on')
			saveHypeSnackSeen('away')
			route.onHypeInput(artist('ヨルシカ'), 'away')
			await settle()
			await Promise.resolve()
			expect(snacks).toHaveLength(0)

			// Signing out and in again clears them (UserStore.clearGuest()).
			clearOnboardingSeenFlags()
			route.onHypeInput(artist('YOASOBI'), 'away')

			await vi.waitFor(() =>
				expect(texts()).toEqual([
					'YOASOBIの全ての新着ライブをプッシュ通知します🔔',
				]),
			)
		})

		// @spec components/infrastructure/fan/web/route/my-artists "Quick changes to one artist"
		it('keys every hype snack by artist so a newer one replaces the earlier', async () => {
			notificationPrompt.pushState.mockResolvedValue('on')

			route.onHypeInput(artist('ヨルシカ'), 'home')
			route.onHypeInput(artist('ヨルシカ'), 'away')
			await vi.waitFor(() => expect(snacks).toHaveLength(2))

			// The snack bar shows only the latest snack of a replaceKey
			// (snack-bar "Replacing an earlier snack").
			expect(snacks.map((snack) => snack.options?.replaceKey)).toEqual([
				'hype:id-1',
				'hype:id-1',
			])
			expect(snacks[1].message).toBe(
				'ヨルシカの全ての新着ライブをプッシュ通知します🔔',
			)
		})

		it('says nothing of a level answered after a newer pick', async () => {
			let answerFirst: (state: string) => void = () => {}
			notificationPrompt.pushState
				.mockReturnValueOnce(
					new Promise((done) => {
						answerFirst = done
					}),
				)
				.mockResolvedValue('on')

			route.onHypeInput(artist('ヨルシカ'), 'home')
			await vi.waitFor(() =>
				expect(notificationPrompt.pushState).toHaveBeenCalledTimes(1),
			)
			route.onHypeInput(artist('ヨルシカ'), 'away')
			await vi.waitFor(() => expect(snacks).toHaveLength(1))
			answerFirst('on')
			await new Promise((done) => setTimeout(done))

			expect(texts()).toEqual([
				'ヨルシカの全ての新着ライブをプッシュ通知します🔔',
			])
		})

		it('says nothing of a level while the registration is unknown', async () => {
			notificationPrompt.pushState.mockResolvedValue('unknown')

			route.onHypeInput(artist('ヨルシカ'), 'away')
			await settle()
			await new Promise((done) => setTimeout(done))

			expect(texts()).toEqual([])
		})

		it('names HOMEエリア without a home', async () => {
			notificationPrompt.pushState.mockResolvedValue('on')
			mockUserStore.currentHome = null

			route.onHypeInput(artist('ヨルシカ'), 'nearby')
			await vi.waitFor(() => expect(snacks).toHaveLength(1))

			expect(texts()).toEqual([
				'ヨルシカのHOMEエリア周辺の新着ライブをプッシュ通知します🔔',
			])
		})
	})

	describe('Edit in the action launcher', () => {
		let fab: {
			register: ReturnType<typeof vi.fn>
			hide: ReturnType<typeof vi.fn>
		}
		let showLauncher: ReturnType<typeof vi.fn>
		let route: InstanceType<typeof MyArtistsRoute>

		/** The ids of the actions the route last contributed to the launcher. */
		const actions = () =>
			((fab.register.mock.lastCall?.[1] ?? []) as { id: string }[]).map(
				(a) => a.id,
			)

		beforeEach(async () => {
			const { IActionMenuService } =
				await import('../../src/services/action-menu-service')
			showLauncher = vi.fn()
			fab = { register: vi.fn(() => vi.fn()), hide: vi.fn(() => showLauncher) }
			const mounted = mount([
				Registration.instance(
					mockIFollowStore,
					new FakeFollowStore(mockFollowService as never),
				),
				Registration.instance(
					mockIFollowPlanStore,
					createMockFollowPlanStore(),
				),
				Registration.instance(mockIRouter, mockRouter),
				Registration.instance(mockIOnboardingService, {
					isOnboarding: false,
					isCompleted: true,
					finish: vi.fn(),
				}),
				Registration.instance(mockIAuthService, mockAuth),
				Registration.instance(mockIGuideService, mockGuide),
				Registration.instance(INotificationPromptService, notificationPrompt),
				Registration.instance(IActionMenuService, fab),
			])
			route = mounted.route
		})

		// @spec components/infrastructure/fan/web/route/my-artists "Edit hidden when there is nothing to edit"
		it('offers only Help while loading or with no followed artist', async () => {
			route.attached()
			expect(actions()).toEqual(['help'])

			mockFollowService.listFollowed.mockResolvedValue([])
			await route.loadArtists()
			route.attached()
			expect(actions()).toEqual(['help'])
		})

		// @spec components/infrastructure/fan/web/route/my-artists "Edit offered in the action launcher"
		// @spec components/infrastructure/fan/web/route/my-artists "Entering edit mode reveals remove controls"
		it('offers Edit next to Help; Edit enters edit mode and hides the launcher', async () => {
			await route.loadArtists()
			route.attached()
			// The shell appends Settings after these (test/app-shell.spec.ts).
			expect(actions()).toEqual(['edit', 'help'])

			const edit = (
				(fab.register.mock.lastCall?.[1] ?? []) as {
					id: string
					invoke(): void
				}[]
			).find((a) => a.id === 'edit')
			edit?.invoke()

			expect(route.editing).toBe(true)
			// The whole launcher is hidden, the Settings item included.
			expect(fab.hide).toHaveBeenCalledWith(route)
			expect(showLauncher).not.toHaveBeenCalled()
		})

		// @spec components/infrastructure/fan/web/route/my-artists "Leaving edit mode hides remove controls"
		it('Done leaves edit mode and brings the launcher back', async () => {
			await route.loadArtists()
			route.editing = true

			route.toggleEditing()

			expect(route.editing).toBe(false)
			expect(showLauncher).toHaveBeenCalledTimes(1)
		})

		// @spec components/infrastructure/fan/web/route/my-artists "Edit mode exits when the last artist is removed"
		it('brings the launcher back when the last artist is removed', async () => {
			await route.loadArtists()
			route.editing = true
			for (let i = route.artists.length - 1; i >= 0; i--) {
				route.unfollowArtist(route.artists[i])
			}
			expect(route.editing).toBe(false)
			expect(showLauncher).toHaveBeenCalledTimes(1)
		})

		// @spec components/infrastructure/fan/web/route/my-artists "Edit mode is not persisted across navigation"
		it('brings the launcher back when the fan leaves the page in edit mode', async () => {
			await route.loadArtists()
			route.editing = true
			route.detaching()
			expect(showLauncher).toHaveBeenCalledTimes(1)
			expect(fab.hide).toHaveBeenCalledTimes(1)
		})
	})

	describe('edit mode markup', () => {
		// @spec components/infrastructure/fan/web/route/my-artists "Remove control is available on all pointer types"
		// @spec components/infrastructure/fan/web/route/my-artists "Default (non-editing) list shows no persistent per-row unfollow control"
		it('shows a one-tap remove button only while editing, in place of the hype dots', async () => {
			const { default: rowHtml } =
				await import('../../src/routes/my-artists/artist-hype-row.html?raw')
			const { default: routeHtml } =
				await import('../../src/routes/my-artists/my-artists-route.html?raw')
			const { default: tableHtml } =
				await import('../../src/routes/my-artists/artist-hype-table.html?raw')
			const remove = rowHtml.match(
				/<td if\.bind="editing" class="artist-remove-col">[\s\S]*?<\/td>/,
			)?.[0]
			// The remove cell exists only in edit mode; the dots only outside it.
			expect(remove).toBeDefined()
			expect(rowHtml).toMatch(
				/<template if\.bind="!editing">\s*<td repeat\.for="level of hypeLevels"/,
			)
			// A plain button activated by click (tap or mouse), with no timed or
			// path-based gesture anywhere on the list; the route unfollows on the
			// row's request and nowhere else.
			expect(remove).toMatch(
				/<button[\s\S]*type="button"[\s\S]*click\.trigger="unfollow\(\)"/,
			)
			for (const html of [rowHtml, tableHtml, routeHtml]) {
				expect(html).not.toMatch(/long-?press|swipe|pointerdown|touchstart/i)
			}
			expect(rowHtml.match(/unfollow\(\)/g)).toHaveLength(1)
			expect(routeHtml.match(/unfollowArtist\(/g)).toHaveLength(1)
			expect(routeHtml).toMatch(
				/unfollow-requested\.trigger="unfollowArtist\(\$event\.detail\.artist\)"/,
			)
		})
	})
})

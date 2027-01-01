import { I18N, I18nConfiguration } from '@aurelia/i18n'
import { tasksSettled } from '@aurelia/runtime'
import { createFixture } from '@aurelia/testing'
import { Code, ConnectError } from '@connectrpc/connect'
import { CustomElement, DI, IEventAggregator, Registration } from 'aurelia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { Snack } from '../../shared/ui/snack-bar/snack'
import { IHistory } from '../../src/adapter/browser/history'
import { ENTRANCE_TOTAL_MS } from '../../src/components/artist-bubbles/bubble-entrance'
import { OnboardingProgress } from '../../src/components/onboarding-progress/onboarding-progress'
import { SvgIcon } from '../../src/components/svg-icon/svg-icon'
import { IAppConfig } from '../../src/config/app-config'
import type { Artist } from '../../src/entities/artist'
import type { CatalogArtist } from '../../src/entities/catalog-artist'
import {
	Events,
	IAnalyticsService,
} from '../../src/lib/analytics/analytics-service'
import ja from '../../src/locales/ja/translation.json'
import { resetRevealEntryForTests } from '../../src/routes/discovery/reveal-timing'
import {
	IActionMenuService,
	type MenuAction,
} from '../../src/services/action-menu-service'
import { IErrorBoundaryService } from '../../src/services/error-boundary-service'
import {
	DailyFollowCapError,
	FollowLimitReached,
	FollowLimitReachedError,
} from '../../src/services/follow-refusal'
import type { StartUpGate } from '../../src/services/start-up-gate'
import { createTestContainer } from '../helpers/create-container'
import { createMockAppConfig } from '../helpers/mock-app-config'
import { createMockErrorBoundary } from '../helpers/mock-error-boundary'
import { createMockHistory } from '../helpers/mock-history'
import { createMockI18n } from '../helpers/mock-i18n'
import { createMockRouter } from '../helpers/mock-router'
import {
	createMockArtistServiceClient,
	createMockConcertService,
	createMockFollowStore,
} from '../helpers/mock-rpc-clients'
import { createMockEventAggregator } from '../helpers/mock-snack'

const mockIArtistStore = DI.createInterface('IArtistStore')
const mockIFollowStore = DI.createInterface('IFollowStore')
const mockIConcertStore = DI.createInterface('IConcertStore')
const mockIRouter = DI.createInterface('IRouter')
const mockIOnboardingService = DI.createInterface('IOnboardingService')
const mockIAuthService = DI.createInterface('IAuthService')
const mockIUserStore = DI.createInterface('IUserStore')
const mockIGuideService = DI.createInterface('IGuideService')

// The real module (other code imports its IRouterEvents) with IRouter
// swapped; the getter defers the read past this hoisted factory.
vi.mock('@aurelia/router', async (importOriginal) => ({
	...(await importOriginal<typeof import('@aurelia/router')>()),
	get IRouter() {
		return mockIRouter
	},
}))

vi.mock('../../src/services/artist-store', () => ({
	IArtistStore: mockIArtistStore,
}))

vi.mock('../../src/services/follow-store', () => ({
	IFollowStore: mockIFollowStore,
}))

vi.mock('../../src/services/concert-store', () => ({
	IConcertStore: mockIConcertStore,
}))

vi.mock('../../src/services/onboarding-service', () => ({
	IOnboardingService: mockIOnboardingService,
}))

vi.mock('../../src/services/user-store', () => ({
	IUserStore: mockIUserStore,
}))
vi.mock('../../src/services/auth-service', () => ({
	IAuthService: mockIAuthService,
}))
vi.mock('../../src/services/guide-service', () => ({
	IGuideService: mockIGuideService,
}))

vi.mock('../../src/routes/discovery/discovery-route.css?raw', () => ({
	default: '',
}))

vi.mock('../../src/routes/discovery/discovery-route.$au.ts', () => ({
	default: { name: 'discovery-route', template: '<template></template>' },
}))

const preloadPhysics = vi.fn(() => Promise.resolve())
vi.mock('../../src/components/artist-bubbles/bubble-physics', () => ({
	preloadPhysics,
}))

vi.mock('../../src/util/detect-country', () => ({
	detectCountryFromTimezone: () => 'Japan',
}))

const { DiscoveryRoute } =
	await import('../../src/routes/discovery/discovery-route')

function makeArtist(id: string, name: string): Artist {
	return { id, name, mbid: '' }
}

function simulateFollow(
	mock: ReturnType<typeof createMockFollowStore>,
	artist: Artist,
): void {
	const artists = mock.followedArtists as Artist[]
	artists.push(artist)
	;(mock.followedIds as Set<string>).add(artist.id)
	;(mock as { followedCount: number }).followedCount = artists.length
}

/**
 * Wait until a Discovery swap's View Transition has finished. A tap while it
 * is still revealing is ignored, so a test that switches twice waits between.
 */
async function swapDone(route: { revealing: boolean }): Promise<void> {
	await vi.waitFor(() => expect(route.revealing).toBe(false))
}

describe('DiscoveryRoute', () => {
	let sut: InstanceType<typeof DiscoveryRoute>
	let mockArtistClient: ReturnType<typeof createMockArtistServiceClient>
	let mockFollowClient: ReturnType<typeof createMockFollowStore>
	let mockConcert: ReturnType<typeof createMockConcertService>
	let mockEa: ReturnType<typeof createMockEventAggregator>
	let mockRouter: ReturnType<typeof createMockRouter>
	let mockHistory: ReturnType<typeof createMockHistory>
	let mockAuth: {
		isAuthenticated: boolean
		signUp: ReturnType<typeof vi.fn>
		ready: Promise<void>
	}
	let mockOnboarding: {
		isOnboarding: boolean
		isCompleted: boolean
		finish: ReturnType<typeof vi.fn>
	}
	let mockAnalytics: {
		capture: ReturnType<typeof vi.fn>
		identify: ReturnType<typeof vi.fn>
		reset: ReturnType<typeof vi.fn>
		getFeatureFlag: ReturnType<typeof vi.fn>
	}
	/** The launcher: the actions the route registered last. */
	let mockFab: {
		actions: MenuAction[]
		register: ReturnType<typeof vi.fn>
		handed: string
	}
	let mockUserStore: { currentHome: string | null }
	let mockGuide: {
		request: ReturnType<typeof vi.fn>
		acted: ReturnType<typeof vi.fn>
		dismiss: ReturnType<typeof vi.fn>
	}

	function buildSut() {
		const container = createTestContainer(
			Registration.instance(IActionMenuService, mockFab),
			Registration.instance(mockIUserStore, mockUserStore),
			Registration.instance(mockIArtistStore, mockArtistClient),
			Registration.instance(mockIFollowStore, mockFollowClient),
			Registration.instance(mockIConcertStore, mockConcert),
			Registration.instance(IEventAggregator, mockEa),
			Registration.instance(mockIRouter, mockRouter),
			Registration.instance(mockIOnboardingService, mockOnboarding),
			Registration.instance(IAnalyticsService, mockAnalytics),
			Registration.instance(IHistory, mockHistory),
			Registration.instance(mockIAuthService, mockAuth),
			Registration.instance(mockIGuideService, mockGuide),
		)
		container.register(DiscoveryRoute)
		const route = container.get(DiscoveryRoute)

		// Stub the artistBubbles ref. The field owner (ArtistBubbleStore) now drives
		// physics via the field binding; the route only calls the absorb flourish.
		route.artistBubbles = {
			pause: vi.fn(),
			resume: vi.fn(),
			endFrameMeasurement: vi.fn(),
			spawnAndAbsorbAfterSearch: vi.fn(),
			bubbleCount: 0,
			canvasRect: { width: 400, height: 600 },
		} as never
		return route
	}

	/** Follows a guest kept on the device, as the store restores them. */
	function keepGuestFollows(artists: Artist[]): void {
		;(mockFollowClient as { guestFollows: unknown[] }).guestFollows =
			artists.map((artist) => ({ artist, hype: 'nearby' }))
		;(
			mockFollowClient.ensureLoaded as ReturnType<typeof vi.fn>
		).mockImplementation(async () => {
			for (const a of artists) simulateFollow(mockFollowClient, a)
			return []
		})
	}

	beforeEach(() => {
		vi.useFakeTimers()
		resetRevealEntryForTests()
		localStorage.clear()
		mockHistory = createMockHistory()
		// Signed in by default: the Concerts view is a signed-in fan's.
		mockAuth = {
			isAuthenticated: true,
			signUp: vi.fn(),
			ready: Promise.resolve(),
		}
		mockGuide = { request: vi.fn(), acted: vi.fn(), dismiss: vi.fn() }
		mockFab = {
			actions: [],
			handed: 'right',
			register: vi.fn((_owner: object, actions: MenuAction[]) => {
				mockFab.actions = actions
				return () => {}
			}),
		}
		mockUserStore = { currentHome: 'JP-13' }

		mockArtistClient = createMockArtistServiceClient()
		mockFollowClient = createMockFollowStore()
		mockConcert = createMockConcertService()
		mockEa = createMockEventAggregator()
		mockRouter = createMockRouter()
		mockOnboarding = {
			isOnboarding: false,
			isCompleted: true,
			finish: vi.fn(),
		}
		mockAnalytics = {
			capture: vi.fn(),
			identify: vi.fn(),
			reset: vi.fn(),
			getFeatureFlag: vi.fn(),
		}
		// Default: follow succeeds and updates mock state
		;(mockFollowClient.follow as ReturnType<typeof vi.fn>).mockImplementation(
			async (artist: Artist) => {
				simulateFollow(mockFollowClient, artist)
			},
		)

		sut = buildSut()
	})

	afterEach(() => {
		vi.useRealTimers()
		vi.restoreAllMocks()
	})

	describe('refreshField', () => {
		// @spec components/infrastructure/fan/web/route/discovery "Default Artists view display"
		it('should load initial artists via artistClient.listTop', async () => {
			;(mockArtistClient.listTop as ReturnType<typeof vi.fn>).mockResolvedValue(
				[makeArtist('a1', 'Artist One')],
			)

			await sut.refreshField()

			expect(mockArtistClient.listTop).toHaveBeenCalledWith('Japan', 50)
		})

		// @spec components/infrastructure/fan/web/route/discovery "User has followed artists (Step 1-b)"
		it('loads the follows before the field, so a fan opening Discovery directly gets seed-similar bubbles', async () => {
			const followed = makeArtist('f1', 'Followed')
			;(
				mockFollowClient.ensureLoaded as ReturnType<typeof vi.fn>
			).mockImplementation(async () => {
				simulateFollow(mockFollowClient, followed)
				return [{ artist: followed, hype: 'watch' }]
			})
			;(
				mockArtistClient.listSimilar as ReturnType<typeof vi.fn>
			).mockResolvedValue(
				Array.from({ length: 30 }, (_, i) => makeArtist(`s${i}`, `S${i}`)),
			)

			await sut.refreshField()

			expect(mockFollowClient.ensureLoaded).toHaveBeenCalled()
			expect(mockArtistClient.listSimilar).toHaveBeenCalledWith('f1', 50)
			expect(sut.bubbleStore.lastInitialLoad?.path).toBe('seed_similar')
		})

		it('still loads the field from top artists when the follows cannot be loaded', async () => {
			;(
				mockFollowClient.ensureLoaded as ReturnType<typeof vi.fn>
			).mockRejectedValue(new Error('unavailable'))
			;(mockArtistClient.listTop as ReturnType<typeof vi.fn>).mockResolvedValue(
				[makeArtist('a1', 'Artist One')],
			)

			await sut.refreshField()

			expect(sut.bubbleStore.field.map((a) => a.id)).toEqual(['a1'])
			expect(mockEa.publish).not.toHaveBeenCalled()
		})

		// @spec components/infrastructure/fan/web/global/ui-primitives "A screen that fails to load"
		it('puts the page error in the field without a snack, and retries from it', async () => {
			const listTop = mockArtistClient.listTop as ReturnType<typeof vi.fn>
			listTop.mockRejectedValueOnce(new Error('fail'))

			sut.loading()
			await vi.runAllTimersAsync()

			expect(sut.bubbleStore.loadFailed).toBe(true)
			expect(mockEa.publish).not.toHaveBeenCalled()

			listTop.mockResolvedValue([makeArtist('a1', 'Artist One')])
			const retry = sut.retryField()
			expect(sut.bubbleStore.loadFailed).toBe(false)
			expect(sut.bubbleStore.field.every((a) => a.isGhost)).toBe(true)
			await retry

			expect(sut.bubbleStore.field.map((a) => a.id)).toEqual(['a1'])
		})

		it('tells the failure with a snack while the field still shows artists', async () => {
			simulateFollow(mockFollowClient, makeArtist('f1', 'Followed'))
			;(
				mockArtistClient.listSimilar as ReturnType<typeof vi.fn>
			).mockResolvedValue([makeArtist('s1', 'Similar')])
			;(mockArtistClient.listTop as ReturnType<typeof vi.fn>).mockRejectedValue(
				new Error('fail'),
			)

			sut.loading()
			await vi.runAllTimersAsync()

			expect(sut.bubbleStore.field.map((a) => a.id)).toEqual(['s1'])
			expect(sut.bubbleStore.loadFailed).toBe(false)
			expect(mockEa.publish).toHaveBeenCalledWith(expect.any(Snack))
			expect(mockEa.published[0].severity).toBe('error')
		})

		it('says nothing when the load fails after the fan left Discovery', async () => {
			simulateFollow(mockFollowClient, makeArtist('f1', 'Followed'))
			;(
				mockArtistClient.listSimilar as ReturnType<typeof vi.fn>
			).mockResolvedValue([makeArtist('s1', 'Similar')])
			;(mockArtistClient.listTop as ReturnType<typeof vi.fn>).mockRejectedValue(
				new Error('fail'),
			)

			const load = sut.refreshField()
			await Promise.resolve()
			sut.detaching()
			await load

			expect(mockEa.publish).not.toHaveBeenCalled()
		})
	})

	describe('loading', () => {
		it('starts downloading the physics engine while the route loads', () => {
			preloadPhysics.mockClear()
			sut.loading()
			expect(preloadPhysics).toHaveBeenCalledTimes(1)
		})

		it('is non-blocking: returns before the initial bubble fetch settles', async () => {
			let resolveLoad: (v: Artist[]) => void = () => {}
			;(mockArtistClient.listTop as ReturnType<typeof vi.fn>).mockReturnValue(
				new Promise((r) => {
					resolveLoad = r
				}),
			)

			// loading() returns synchronously (void) without awaiting the fetch, so
			// the router attaches the view immediately.
			const result = sut.loading()

			expect(result).toBeUndefined()
			// The fetch starts once the follows have loaded, without blocking loading().
			await vi.runAllTimersAsync()
			expect(mockArtistClient.listTop).toHaveBeenCalled()

			resolveLoad([])
		})

		// @spec components/infrastructure/fan/web/route/discovery "Follow state hydration on page reload"
		it('restores persisted guest follows before the field loads and excludes them from it', async () => {
			mockOnboarding.isOnboarding = true
			const restored = makeArtist('g1', 'Guest Artist')
			keepGuestFollows([restored])
			;(
				mockArtistClient.listSimilar as ReturnType<typeof vi.fn>
			).mockResolvedValue([restored, makeArtist('s1', 'Similar')])

			sut.loading()
			// @spec components/infrastructure/fan/web/global/app-shell "The first frame shows what is already known"
			// Restored by the time the hook returns, ahead of the field's read.
			expect(sut.followedIds.has('g1')).toBe(true)
			expect(mockArtistClient.listSimilar).not.toHaveBeenCalled()
			await vi.runAllTimersAsync()

			expect(mockArtistClient.listSimilar).toHaveBeenCalledWith('g1', 50)
			expect(sut.bubbleStore.field.map((a) => a.id)).not.toContain('g1')
		})

		// @spec components/infrastructure/fan/web/route/discovery "Concert check at page load uses List RPC"
		// @spec components/infrastructure/fan/web/route/discovery "Pre-seeded follows on page reload"
		it('should call listByArtist (not searchNewConcerts) for pre-seeded guest follows during onboarding', async () => {
			mockOnboarding.isOnboarding = true
			// The follow service facade now owns the persisted guest queue; the
			// route reads it via `guestFollows` (no IGuestService).
			const restored = [
				makeArtist('g1', 'Guest Artist'),
				makeArtist('g2', 'Second Guest'),
			]
			keepGuestFollows(restored)

			await sut.loading()

			expect(sut.followedCount).toBe(2)
			expect(mockConcert.listByArtist).toHaveBeenCalledWith('g1')
			expect(mockConcert.listByArtist).toHaveBeenCalledWith('g2')
		})
	})

	describe('clearSearch', () => {
		// @spec components/infrastructure/fan/web/route/discovery "Clear search restores Artists view"
		it('empties the query and resumes the bubble canvas', () => {
			sut.search.searchQuery = 'something'
			expect(sut.artistBubbles.pause).toHaveBeenCalled()

			sut.clearSearch()

			expect(sut.search.searchQuery).toBe('')
			expect(sut.search.isSearchMode).toBe(false)
			expect(sut.artistBubbles.resume).toHaveBeenCalled()
		})
	})

	describe('search status for screen readers', () => {
		it('says no result count while the search is pending', () => {
			sut.search.searchQuery = 'vau'

			expect(sut.srStatusText).not.toContain('discovery.srSearchResults')
		})

		it('says the count once the search is answered', async () => {
			;(mockArtistClient.search as ReturnType<typeof vi.fn>).mockResolvedValue(
				[],
			)
			sut.search.searchQuery = 'vau'
			sut.search.searchNow()
			await vi.advanceTimersByTimeAsync(0)

			expect(sut.srStatusText).toContain('discovery.srSearchResults count=0')
		})
	})

	describe('search mode', () => {
		// @spec components/infrastructure/fan/web/route/discovery "Entering search mode"
		// @spec components/infrastructure/fan/web/route/discovery "Search mode pauses the simulation"
		// @spec components/infrastructure/fan/web/route/discovery "Exiting search mode"
		// @spec components/infrastructure/fan/web/route/discovery "Search mode hides the progress"
		it('hides the bubbles and the header progress while searching, and restores them when the query is cleared', () => {
			mockOnboarding.isOnboarding = true
			expect(sut.showProgress).toBe(true)

			sut.search.searchQuery = 'vau'

			expect(sut.search.isSearchMode).toBe(true)
			expect(sut.artistBubbles.pause).toHaveBeenCalled()
			expect(sut.showProgress).toBe(false)

			sut.search.searchQuery = ''

			expect(sut.search.isSearchMode).toBe(false)
			expect(sut.artistBubbles.resume).toHaveBeenCalled()
			expect(sut.showProgress).toBe(true)
		})
	})

	describe('onReset', () => {
		// @spec components/infrastructure/fan/web/route/discovery "Reset restores global Top 50"
		// @spec components/infrastructure/fan/web/route/discovery "Reset replaces the pool with global top artists"
		it('replaces the field with the top 50, without the follow-seeded path and without followed artists', async () => {
			const followed = makeArtist('f1', 'Followed')
			simulateFollow(mockFollowClient, followed)
			;(mockArtistClient.listTop as ReturnType<typeof vi.fn>).mockResolvedValue(
				[followed, makeArtist('t1', 'Top')],
			)
			;(mockArtistClient.listSimilar as ReturnType<typeof vi.fn>).mockClear()

			await sut.onReset()

			expect(mockArtistClient.listTop).toHaveBeenLastCalledWith('Japan', 50)
			expect(mockArtistClient.listSimilar).not.toHaveBeenCalled()
			expect(sut.bubbleStore.field.map((a) => a.id)).toEqual(['t1'])
		})

		it('runs one reset at a time, and lets the next one in once it ends', async () => {
			let finish: (artists: Artist[]) => void = () => {}
			;(mockArtistClient.listTop as ReturnType<typeof vi.fn>).mockReturnValue(
				new Promise<Artist[]>((r) => {
					finish = r
				}),
			)
			;(mockArtistClient.listTop as ReturnType<typeof vi.fn>).mockClear()

			const first = sut.onReset()
			expect(sut.resetting).toBe(true)
			await sut.onReset()
			finish([makeArtist('t1', 'Top')])
			await first

			expect(mockArtistClient.listTop).toHaveBeenCalledTimes(1)
			expect(sut.resetting).toBe(false)
		})
	})

	describe('onFollowFromSearch', () => {
		// @spec components/infrastructure/fan/web/route/discovery "Concert check after follow uses List RPC"
		// @spec components/infrastructure/fan/web/route/discovery "Onboarding user searches for an artist"
		it('should follow artist and call listByArtist (not searchNewConcerts)', async () => {
			mockOnboarding.isOnboarding = true
			vi.spyOn(globalThis, 'requestAnimationFrame').mockImplementation((cb) => {
				cb(0)
				return 0
			})

			await sut.onFollowFromSearch(makeArtist('a1', 'Artist'))

			expect(mockFollowClient.follow).toHaveBeenCalledWith(
				expect.objectContaining({ id: 'a1' }),
			)
			expect(mockConcert.listByArtist).toHaveBeenCalledWith('a1')
		})

		it('should not follow already-followed artist', async () => {
			vi.spyOn(globalThis, 'requestAnimationFrame').mockImplementation((cb) => {
				cb(0)
				return 0
			})

			await sut.onFollowFromSearch(makeArtist('a1', 'Artist'))

			// Try to follow again
			await sut.onFollowFromSearch(makeArtist('a1', 'Artist'))

			expect(mockFollowClient.follow).toHaveBeenCalledTimes(1)
		})

		// @spec components/infrastructure/fan/web/route/discovery "Follow failure rolls back and stays in search mode"
		it('should stay in search mode on follow failure and say the follow failed', async () => {
			;(mockFollowClient.follow as ReturnType<typeof vi.fn>).mockRejectedValue(
				new Error('network error'),
			)
			sut.search.searchQuery = 'test'
			sut.search.searchResults = [makeArtist('a1', 'Fail')]

			await sut.onFollowFromSearch(makeArtist('a1', 'Fail'))

			expect(sut.search.isSearchMode).toBe(true)
			expect(sut.search.searchQuery).toBe('test')
			expect(sut.search.searchResults).toHaveLength(1)
			expect(sut.artistBubbles.spawnAndAbsorbAfterSearch).not.toHaveBeenCalled()
			expect(mockEa.published).toHaveLength(1)
			expect(mockEa.published[0].severity).toBe('error')
			expect(mockEa.published[0].message).toBe(
				'discovery.followFailed name=Fail',
			)
		})

		// @spec components/infrastructure/fan/web/route/discovery "Follow from search triggers absorption"
		// @spec components/infrastructure/fan/web/route/discovery "Search input is cleared after follow"
		it('should exit search mode and trigger the absorb flourish on success', async () => {
			sut.search.isSearchMode = true
			sut.search.searchQuery = 'query'
			sut.search.searchResults = [makeArtist('a1', 'Artist')]

			const artist = makeArtist('a1', 'Artist')
			await sut.onFollowFromSearch(artist)

			expect(sut.search.isSearchMode).toBe(false)
			expect(sut.search.searchQuery).toBe('')
			expect(sut.search.searchResults).toHaveLength(0)
			// The route removes the artist from the field and delegates the absorb
			// animation to the canvas (which owns the rAF + zero-rect guard).
			expect(sut.artistBubbles.spawnAndAbsorbAfterSearch).toHaveBeenCalledWith(
				artist,
			)
		})
	})

	describe('onFollowFromSearch with an Ambiguous result', () => {
		const lisa: Artist = {
			id: 'lisa',
			name: 'Lisa',
			mbid: 'm-it',
			mbidStatus: 'ambiguous',
		}
		const namesakes: CatalogArtist[] = [
			{
				mbid: 'm-jp',
				name: 'LiSA',
				localName: 'LiSA',
				description: '日本の歌手',
				country: 'JP',
				beginYear: 1987,
			},
			{
				mbid: 'm-bp',
				name: 'LISA',
				localName: 'リサ',
				description: 'BLACKPINKのメンバー',
			},
		]
		const chosenLiSA: Artist = {
			id: 'lisa-jp',
			name: 'LiSA',
			mbid: 'm-jp',
			mbidStatus: 'verified',
		}
		let ask: ReturnType<typeof vi.fn>

		beforeEach(() => {
			ask = vi.fn()
			sut.namesakeSheet = { ask } as never
			;(
				mockArtistClient.listNamesakes as ReturnType<typeof vi.fn>
			).mockResolvedValue(namesakes)
			;(
				mockArtistClient.chooseNamesake as ReturnType<typeof vi.fn>
			).mockResolvedValue(chosenLiSA)
		})

		// @spec components/infrastructure/fan/web/route/discovery "Two namesakes"
		it('asks which namesake the fan means and follows nothing yet', async () => {
			ask.mockReturnValue(new Promise(() => {}))

			void sut.onFollowFromSearch(lisa)
			await vi.waitFor(() => expect(ask).toHaveBeenCalled())

			expect(mockArtistClient.listNamesakes).toHaveBeenCalledWith('lisa')
			expect(ask).toHaveBeenCalledWith('Lisa', namesakes)
			expect(mockFollowClient.follow).not.toHaveBeenCalled()
		})

		// @spec components/infrastructure/fan/web/route/discovery "Namesake chosen"
		it('follows the artist ChooseNamesake returns and absorbs it as a search result', async () => {
			ask.mockResolvedValue(namesakes[0])
			sut.search.isSearchMode = true
			sut.search.searchQuery = 'Lisa'

			await sut.onFollowFromSearch(lisa)

			expect(mockArtistClient.chooseNamesake).toHaveBeenCalledWith(
				'lisa',
				'm-jp',
			)
			expect(mockFollowClient.follow).toHaveBeenCalledWith(chosenLiSA)
			expect(sut.search.searchQuery).toBe('')
			expect(sut.artistBubbles.spawnAndAbsorbAfterSearch).toHaveBeenCalledWith(
				chosenLiSA,
			)
			expect(mockConcert.listByArtist).toHaveBeenCalledWith('lisa-jp')
		})

		// @spec components/infrastructure/fan/web/route/discovery "Sheet closed"
		it('follows nothing when the fan closes the sheet', async () => {
			ask.mockResolvedValue(null)

			await sut.onFollowFromSearch(lisa)

			expect(mockArtistClient.chooseNamesake).not.toHaveBeenCalled()
			expect(mockFollowClient.follow).not.toHaveBeenCalled()
			expect(mockEa.published).toHaveLength(0)
		})

		// @spec components/infrastructure/fan/web/route/discovery "One namesake recorded"
		it('follows the one recorded namesake without asking', async () => {
			;(
				mockArtistClient.listNamesakes as ReturnType<typeof vi.fn>
			).mockResolvedValue([namesakes[1]])
			const registered: Artist = {
				id: 'blackpink-lisa',
				name: 'LISA',
				mbid: 'm-bp',
				mbidStatus: 'verified',
			}
			;(
				mockArtistClient.chooseNamesake as ReturnType<typeof vi.fn>
			).mockResolvedValue(registered)

			await sut.onFollowFromSearch(lisa)

			expect(ask).not.toHaveBeenCalled()
			expect(mockArtistClient.chooseNamesake).toHaveBeenCalledWith(
				'lisa',
				'm-bp',
			)
			expect(mockFollowClient.follow).toHaveBeenCalledWith(registered)
		})

		it('says the follow failed and follows nothing when reading the namesakes fails', async () => {
			;(
				mockArtistClient.listNamesakes as ReturnType<typeof vi.fn>
			).mockRejectedValue(new Error('network'))

			await sut.onFollowFromSearch(lisa)

			expect(mockFollowClient.follow).not.toHaveBeenCalled()
			expect(mockEa.published).toHaveLength(1)
			expect(mockEa.published[0].message).toBe(
				'discovery.followFailed name=Lisa',
			)
		})

		it('says the follow failed and follows nothing when no namesake is recorded', async () => {
			;(
				mockArtistClient.listNamesakes as ReturnType<typeof vi.fn>
			).mockResolvedValue([])

			await sut.onFollowFromSearch(lisa)

			expect(ask).not.toHaveBeenCalled()
			expect(mockFollowClient.follow).not.toHaveBeenCalled()
			expect(mockEa.published[0].message).toBe(
				'discovery.followFailed name=Lisa',
			)
		})

		it('says the follow failed and follows nothing when the choice fails', async () => {
			ask.mockResolvedValue(namesakes[0])
			;(
				mockArtistClient.chooseNamesake as ReturnType<typeof vi.fn>
			).mockRejectedValue(new Error('network'))

			await sut.onFollowFromSearch(lisa)

			expect(mockFollowClient.follow).not.toHaveBeenCalled()
			expect(mockEa.published[0].message).toBe(
				'discovery.followFailed name=Lisa',
			)
		})
	})

	describe('onArtistSelected', () => {
		// @spec components/infrastructure/fan/web/route/discovery "Concert check after follow uses List RPC"
		// @spec components/infrastructure/fan/web/route/discovery "Guest user follows artist via bubble tap"
		it('should follow artist and call listByArtist (not searchNewConcerts) via event detail', async () => {
			const artist = makeArtist('a1', 'Artist One')
			const event = new CustomEvent('artist-selected', {
				detail: { artist, position: { x: 100, y: 200 } },
			})

			await sut.onArtistSelected(event)

			expect(mockFollowClient.follow).toHaveBeenCalledWith(
				expect.objectContaining({ id: 'a1' }),
			)
			expect(mockConcert.listByArtist).toHaveBeenCalledWith('a1')
		})

		// @spec components/infrastructure/fan/web/route/discovery "Already-followed artists"
		it('shows no bubble for a followed artist, and takes a bubble out as soon as its artist is followed', async () => {
			simulateFollow(mockFollowClient, makeArtist('f1', 'Followed'))
			;(mockArtistClient.listTop as ReturnType<typeof vi.fn>).mockResolvedValue(
				[makeArtist('f1', 'Followed'), makeArtist('a2', 'Other')],
			)
			await sut.refreshField()
			expect(sut.bubbleStore.field.map((a) => a.id)).toEqual(['a2'])

			let answer: () => void = () => {}
			;(
				mockFollowClient.follow as ReturnType<typeof vi.fn>
			).mockReturnValueOnce(
				new Promise<void>((r) => {
					answer = r
				}),
			)
			const selected = sut.onArtistSelected(
				new CustomEvent('artist-selected', {
					cancelable: true,
					detail: {
						artist: makeArtist('a2', 'Other'),
						position: { x: 0, y: 0 },
					},
				}),
			)
			// Gone before the follow is answered.
			expect(sut.bubbleStore.field.map((a) => a.id)).toEqual([])
			answer()
			await selected
		})

		// @spec components/infrastructure/fan/web/route/discovery "Following an already-followed artist"
		it('cancels the canvas’s tap on an already-followed artist: the bubble stays, no follow and no similar request', async () => {
			const artist = makeArtist('a1', 'Artist')
			;(mockArtistClient.listTop as ReturnType<typeof vi.fn>).mockResolvedValue(
				[artist, makeArtist('a2', 'Other')],
			)
			await sut.refreshField()
			simulateFollow(mockFollowClient, artist)
			const fieldBefore = sut.bubbleStore.field.map((a) => a.id)
			// The event exactly as artist-bubbles dispatches it: the canvas keeps
			// the bubble and sends no need-more-bubbles when it is cancelled
			// (test/components/artist-bubbles.spec.ts, "keeps the bubble in the
			// field when the parent cancels the tap").
			const event = new CustomEvent('artist-selected', {
				bubbles: true,
				cancelable: true,
				detail: { artist, position: { x: 0, y: 0 } },
			})

			await sut.onArtistSelected(event)

			expect(event.defaultPrevented).toBe(true)
			expect(sut.bubbleStore.field.map((a) => a.id)).toEqual(fieldBefore)
			expect(mockFollowClient.follow).not.toHaveBeenCalled()
			expect(mockArtistClient.listSimilar).not.toHaveBeenCalled()
		})

		it('should rollback bubble on follow failure', async () => {
			;(mockFollowClient.follow as ReturnType<typeof vi.fn>).mockRejectedValue(
				new Error('rpc fail'),
			)

			const artist = makeArtist('a1', 'RollbackArtist')
			const event = new CustomEvent('artist-selected', {
				detail: { artist, position: { x: 50, y: 50 } },
			})
			await sut.onArtistSelected(event)

			expect(mockConcert.listByArtist).not.toHaveBeenCalled()
		})

		// @spec components/infrastructure/fan/web/route/discovery "Signed-in follow fails"
		// @spec components/infrastructure/fan/web/route/discovery "Follow RPC called on bubble tap"
		it('should re-add the bubble to the field and say the follow failed', async () => {
			;(mockFollowClient.follow as ReturnType<typeof vi.fn>).mockRejectedValue(
				new Error('fail'),
			)

			const event = new CustomEvent('artist-selected', {
				detail: {
					artist: makeArtist('a1', 'Respawn'),
					position: { x: 100, y: 200 },
				},
			})
			await sut.onArtistSelected(event)

			// Rollback re-adds it to the field (the reconcile pops it back in at the
			// tap position via the recorded placement hint).
			expect(sut.bubbleStore.field.some((a) => a.id === 'a1')).toBe(true)
			expect(sut.bubbleStore.pendingPlacements.get('a1')).toEqual({
				x: 100,
				y: 200,
			})
			expect(mockEa.published).toHaveLength(1)
			expect(mockEa.published[0].severity).toBe('error')
			expect(mockEa.published[0].message).toBe(
				'discovery.followFailed name=Respawn',
			)
		})

		// @spec components/infrastructure/fan/web/route/discovery "Follow RPC called on bubble tap"
		it('shows the follow at once, before the server answers', async () => {
			;(mockArtistClient.listTop as ReturnType<typeof vi.fn>).mockResolvedValue(
				[makeArtist('a1', 'Pending')],
			)
			await sut.refreshField()
			let answer: () => void = () => {}
			;(mockFollowClient.follow as ReturnType<typeof vi.fn>).mockReturnValue(
				new Promise<void>((r) => {
					answer = r
				}),
			)

			const selected = sut.onArtistSelected(
				new CustomEvent('artist-selected', {
					detail: {
						artist: makeArtist('a1', 'Pending'),
						position: { x: 1, y: 1 },
					},
				}),
			)

			expect(sut.bubbleStore.field.some((a) => a.id === 'a1')).toBe(false)
			answer()
			await selected
		})

		describe('at the follow limit', () => {
			const DISCOVERY = 'components/infrastructure/fan/web/route/discovery'
			const tapped = makeArtist('a31', 'Thirty One')
			let event: CustomEvent<{
				artist: typeof tapped
				position: { x: number; y: number }
			}>
			const tap = () => {
				event = new CustomEvent('artist-selected', {
					cancelable: true,
					detail: { artist: tapped, position: { x: 10, y: 20 } },
				})
				return sut.onArtistSelected(event)
			}
			const limitSheets = () =>
				mockEa.publish.mock.calls
					.map(([m]) => m)
					.filter(
						(m): m is FollowLimitReached => m instanceof FollowLimitReached,
					)

			beforeEach(async () => {
				;(
					mockArtistClient.listTop as ReturnType<typeof vi.fn>
				).mockResolvedValue([tapped])
				await sut.refreshField()
			})

			// @spec components/infrastructure/fan/web/route/discovery "Signed-in fan at the limit taps a bubble"
			// @spec stories/choose-a-follow-plan "LIVE HOUSE fan taps a 31st artist"
			it(`@spec ${DISCOVERY} "Signed-in fan at the limit taps a bubble"`, async () => {
				;(
					mockFollowClient.isAtLimit as ReturnType<typeof vi.fn>
				).mockReturnValue(true)

				await tap()

				// The field keeps the bubble it was about to take out.
				expect(event.defaultPrevented).toBe(true)
				expect(mockFollowClient.follow).not.toHaveBeenCalled()
				expect(mockConcert.listByArtist).not.toHaveBeenCalled()
				expect(sut.bubbleStore.field.some((a) => a.id === 'a31')).toBe(true)
				expect(limitSheets().map((m) => m.artist)).toEqual([tapped])
				expect(mockEa.published).toEqual([])
			})

			it(`@spec ${DISCOVERY} "Server refuses at the limit"`, async () => {
				;(
					mockFollowClient.follow as ReturnType<typeof vi.fn>
				).mockRejectedValue(new FollowLimitReachedError())

				await tap()

				expect(sut.bubbleStore.field.some((a) => a.id === 'a31')).toBe(true)
				expect(limitSheets().map((m) => m.artist)).toEqual([tapped])
				expect(mockEa.published).toEqual([])
				expect(mockConcert.listByArtist).not.toHaveBeenCalled()
			})

			it(`@spec ${DISCOVERY} "Guest at 30 taps a bubble"`, async () => {
				mockAuth.isAuthenticated = false
				;(
					mockFollowClient.isAtLimit as ReturnType<typeof vi.fn>
				).mockReturnValue(true)

				await tap()

				expect(mockFollowClient.follow).not.toHaveBeenCalled()
				expect(limitSheets().map((m) => m.artist)).toEqual([tapped])
			})

			it(`@spec ${DISCOVERY} "Daily cap reached"`, async () => {
				;(
					mockFollowClient.follow as ReturnType<typeof vi.fn>
				).mockRejectedValue(new DailyFollowCapError())

				await tap()

				expect(sut.bubbleStore.field.some((a) => a.id === 'a31')).toBe(true)
				expect(limitSheets()).toEqual([])
				expect(mockEa.published.map((s) => [s.message, s.severity])).toEqual([
					['followLimit.dailyCap', 'info'],
				])
			})
		})

		// @spec components/infrastructure/fan/web/route/discovery "Snack notification on concert found"
		// @spec components/infrastructure/fan/web/route/discovery "Live event notification on artist follow"
		it('announces the upcoming live events the lookup finds', async () => {
			;(mockConcert.listByArtist as ReturnType<typeof vi.fn>).mockResolvedValue(
				[{ id: 'c1' }],
			)

			await sut.onArtistSelected(
				new CustomEvent('artist-selected', {
					detail: {
						artist: makeArtist('a1', 'Vaundy'),
						position: { x: 0, y: 0 },
					},
				}),
			)
			await vi.runAllTimersAsync()

			expect(mockConcert.addArtistWithConcerts).toHaveBeenCalledWith('a1')
			expect(mockEa.published).toHaveLength(1)
			expect(mockEa.published[0].message).toBe(
				'discovery.hasUpcomingEvents name=Vaundy',
			)
		})

		// @spec components/infrastructure/fan/web/route/discovery "Only past concerts"
		// @spec components/infrastructure/fan/web/route/discovery "No notification for an artist with only past events"
		it('counts no concert when the lookup returns only past ones', async () => {
			const past = (month: number) => ({
				event: { localDate: { value: { year: 2020, month, day: 1 } } },
			})
			;(mockConcert.listByArtist as ReturnType<typeof vi.fn>).mockResolvedValue(
				[past(1), past(2), past(3), past(4)],
			)

			// The one follow, and a found concert that moves the progress as the
			// store's does.
			;(mockFollowClient as { followedCount: number }).followedCount = 1
			;(
				mockConcert.addArtistWithConcerts as ReturnType<typeof vi.fn>
			).mockImplementation(() => {
				;(
					mockConcert as { artistsWithConcertsCount: number }
				).artistsWithConcertsCount += 1
			})

			await sut.onArtistSelected(
				new CustomEvent('artist-selected', {
					detail: {
						artist: makeArtist('a1', 'back number'),
						position: { x: 0, y: 0 },
					},
				}),
			)
			await vi.runAllTimersAsync()

			expect(mockConcert.addArtistWithConcerts).not.toHaveBeenCalled()
			expect(mockEa.published).toHaveLength(0)
			// One follow without a concert: 1 of 5, not 1 of 3.
			expect(sut.readiness).toBeCloseTo(0.2)
		})

		// @spec components/infrastructure/fan/web/route/discovery "No notification for artists without events"
		it('shows no snack when the lookup finds no live event', async () => {
			await sut.onArtistSelected(
				new CustomEvent('artist-selected', {
					detail: {
						artist: makeArtist('a1', 'Quiet'),
						position: { x: 0, y: 0 },
					},
				}),
			)
			await vi.runAllTimersAsync()

			expect(mockConcert.addArtistWithConcerts).not.toHaveBeenCalled()
			expect(mockEa.published).toHaveLength(0)
		})
	})

	describe('onNeedMoreBubbles', () => {
		// @spec components/infrastructure/fan/web/route/discovery "Tap on a revealed artist while other bubbles are still ghosts"
		it('adds similar artists after the initial load for a tap during the reveal, with no unavailable snack', async () => {
			simulateFollow(mockFollowClient, makeArtist('f1', 'Followed'))
			let answerSeed: (v: Artist[]) => void = () => {}
			;(
				mockArtistClient.listSimilar as ReturnType<typeof vi.fn>
			).mockImplementation((id: string) =>
				id === 'f1'
					? new Promise<Artist[]>((r) => {
							answerSeed = r
						})
					: Promise.resolve([makeArtist('tapSim', 'Tap Similar')]),
			)
			;(mockArtistClient.listTop as ReturnType<typeof vi.fn>).mockResolvedValue(
				[],
			)
			sut.loading()
			// Let the follows load so the initial load is in flight.
			await vi.advanceTimersByTimeAsync(0)
			expect(mockArtistClient.listSimilar).toHaveBeenCalledWith('f1', 50)
			answerSeed([makeArtist('r1', 'Revealed')])

			// The fan taps the revealed artist before the initial load finished.
			const tapped = makeArtist('r1', 'Revealed')
			const selected = sut.onArtistSelected(
				new CustomEvent('artist-selected', {
					detail: { artist: tapped, position: { x: 5, y: 5 } },
				}),
			)
			await sut.onNeedMoreBubbles(
				new CustomEvent('need-more-bubbles', {
					detail: {
						artistId: 'r1',
						artistName: 'Revealed',
						position: { x: 5, y: 5 },
					},
				}),
			)
			await selected

			expect(mockFollowClient.follow).toHaveBeenCalledWith(tapped)
			expect(sut.bubbleStore.field.some((a) => a.id === 'tapSim')).toBe(true)
			expect(mockEa.publish).not.toHaveBeenCalledWith(expect.any(Snack))
		})

		it('says to try later, not that none were found, when similar artists are refused for too many calls', async () => {
			;(
				mockArtistClient.listSimilar as ReturnType<typeof vi.fn>
			).mockRejectedValue(new ConnectError('refused', Code.ResourceExhausted))

			await sut.onNeedMoreBubbles(
				new CustomEvent('need-more-bubbles', {
					detail: {
						artistId: 'a1',
						artistName: 'Tapped',
						position: { x: 1, y: 1 },
					},
				}),
			)

			expect(mockEa.publish).toHaveBeenCalledWith(
				expect.objectContaining({ message: 'common.tooMany' }),
			)
			expect(mockArtistClient.listSimilar).toHaveBeenCalledTimes(1)
		})

		// @spec components/infrastructure/fan/web/route/discovery "Similar artist bubble spawning"
		// @spec components/infrastructure/fan/web/route/discovery "Successful tap and refill (Steps 3-4)"
		it('should fetch similar artists and add them at the tap position', async () => {
			const similar = [makeArtist('s1', 'Similar 1')]
			;(
				mockArtistClient.listSimilar as ReturnType<typeof vi.fn>
			).mockResolvedValue(similar)

			const event = new CustomEvent('need-more-bubbles', {
				detail: {
					artistId: 'a1',
					artistName: 'Tapped',
					position: { x: 50, y: 50 },
				},
			})

			await sut.onNeedMoreBubbles(event)

			expect(mockArtistClient.listSimilar).toHaveBeenCalledWith('a1', 30)
			// The field owner puts the similar artist first, so it is shown at
			// once, with the tap-position placement.
			expect(sut.bubbleStore.field[0]?.id).toBe('s1')
			expect(sut.bubbleStore.pendingPlacements.get('s1')).toEqual({
				x: 50,
				y: 50,
			})
		})

		// @spec components/infrastructure/fan/web/route/discovery "Successful tap and refill (Steps 3-4)"
		it('brings both artists’ similar artists for two quick taps, with no unavailable snack and no duplicate', async () => {
			;(mockArtistClient.listTop as ReturnType<typeof vi.fn>).mockResolvedValue(
				[makeArtist('a1', 'First'), makeArtist('a2', 'Second')],
			)
			await sut.refreshField()
			let answerFirst: (v: Artist[]) => void = () => {}
			;(mockArtistClient.listSimilar as ReturnType<typeof vi.fn>)
				.mockImplementationOnce(
					() =>
						new Promise<Artist[]>((r) => {
							answerFirst = r
						}),
				)
				.mockResolvedValueOnce([
					makeArtist('shared', 'Shared'),
					makeArtist('s2', 'Second Similar'),
				])
			const tap = (artistId: string, artistName: string) =>
				sut.onNeedMoreBubbles(
					new CustomEvent('need-more-bubbles', {
						detail: { artistId, artistName, position: { x: 1, y: 1 } },
					}),
				)

			const first = tap('a1', 'First')
			const second = tap('a2', 'Second')
			await vi.advanceTimersByTimeAsync(0)
			expect(mockArtistClient.listSimilar).toHaveBeenCalledTimes(1)
			answerFirst([
				makeArtist('shared', 'Shared'),
				makeArtist('s1', 'First Similar'),
			])
			await Promise.all([first, second])

			expect(
				(
					mockArtistClient.listSimilar as ReturnType<typeof vi.fn>
				).mock.calls.map((c) => c[0]),
			).toEqual(['a1', 'a2'])
			const ids = sut.bubbleStore.field.map((a) => a.id)
			expect(ids).toEqual(expect.arrayContaining(['s1', 's2', 'shared']))
			expect(new Set(ids).size).toBe(ids.length)
			expect(mockEa.published).toHaveLength(0)
		})

		// @spec components/infrastructure/fan/web/route/discovery "Similar artists fully deduplicated"
		// @spec stories/discover-artists "Artist few people listen to"
		it('should fall back to top artists when similar returns empty', async () => {
			;(
				mockArtistClient.listSimilar as ReturnType<typeof vi.fn>
			).mockResolvedValue([])
			;(mockArtistClient.listTop as ReturnType<typeof vi.fn>).mockResolvedValue(
				[makeArtist('t1', 'Top Fallback')],
			)

			const event = new CustomEvent('need-more-bubbles', {
				detail: {
					artistId: 'a1',
					artistName: 'NoSimilar',
					position: { x: 0, y: 0 },
				},
			})
			await sut.onNeedMoreBubbles(event)

			expect(mockArtistClient.listTop).toHaveBeenCalled()
			expect(sut.bubbleStore.field.some((a) => a.id === 't1')).toBe(true)
		})

		// @spec components/infrastructure/fan/web/route/discovery "Adding bubbles exceeding capacity"
		it('puts similar artists first and drops the last members when the field is full', async () => {
			// Fill the field to MAX with oldest→newest.
			const initial = Array.from({ length: 50 }, (_, i) =>
				makeArtist(`existing${i}`, `Existing ${i}`),
			)
			;(mockArtistClient.listTop as ReturnType<typeof vi.fn>).mockResolvedValue(
				initial,
			)
			await sut.refreshField()
			expect(sut.bubbleStore.field).toHaveLength(50)

			const similar = [makeArtist('new1', 'New One')]
			;(
				mockArtistClient.listSimilar as ReturnType<typeof vi.fn>
			).mockResolvedValue(similar)

			const event = new CustomEvent('need-more-bubbles', {
				detail: {
					artistId: 'a1',
					artistName: 'Source',
					position: { x: 0, y: 0 },
				},
			})
			await sut.onNeedMoreBubbles(event)

			// The similar artist goes first; the last member leaves; still 50.
			expect(sut.bubbleStore.field).toHaveLength(50)
			expect(sut.bubbleStore.field[0].id).toBe('new1')
			expect(sut.bubbleStore.field.some((a) => a.id === 'existing49')).toBe(
				false,
			)
		})

		// @spec components/infrastructure/fan/web/route/discovery "No similar artists found"
		// @spec components/infrastructure/fan/web/route/discovery "Top artist pool also exhausted"
		it('should show info snack when no new bubbles are available, and leave the field unchanged', async () => {
			;(mockArtistClient.listTop as ReturnType<typeof vi.fn>).mockResolvedValue(
				[makeArtist('k1', 'Kept 1'), makeArtist('k2', 'Kept 2')],
			)
			await sut.refreshField()
			const before = sut.bubbleStore.field.map((a) => a.id)
			;(
				mockArtistClient.listSimilar as ReturnType<typeof vi.fn>
			).mockResolvedValue([])
			// The top artists the fallback gets are all on the field already.
			;(mockArtistClient.listTop as ReturnType<typeof vi.fn>).mockResolvedValue(
				[makeArtist('k1', 'Kept 1')],
			)

			const event = new CustomEvent('need-more-bubbles', {
				detail: {
					artistId: 'a1',
					artistName: 'Exhausted',
					position: { x: 0, y: 0 },
				},
			})
			await sut.onNeedMoreBubbles(event)

			expect(mockEa.published.length).toBe(1)
			expect(mockEa.published[0].severity).toBe('info')
			expect(mockEa.published[0].message).toBe(
				'discovery.similarArtistsUnavailable name=Exhausted',
			)
			expect(sut.bubbleStore.field.map((a) => a.id)).toEqual(before)
		})

		// @spec components/infrastructure/fan/web/route/discovery "ListSimilar RPC failure"
		it('should show warning snack on fetch failure and evict nothing', async () => {
			;(mockArtistClient.listTop as ReturnType<typeof vi.fn>).mockResolvedValue(
				[makeArtist('kept', 'Kept')],
			)
			await sut.refreshField()
			;(
				mockArtistClient.listSimilar as ReturnType<typeof vi.fn>
			).mockRejectedValue(new Error('network'))

			const event = new CustomEvent('need-more-bubbles', {
				detail: {
					artistId: 'a1',
					artistName: 'Failing',
					position: { x: 0, y: 0 },
				},
			})
			await sut.onNeedMoreBubbles(event)

			expect(mockEa.published.length).toBe(1)
			expect(mockEa.published[0].severity).toBe('warning')
			expect(sut.bubbleStore.field.map((a) => a.id)).toEqual(['kept'])
		})
	})

	describe('loading with existing followed artists (seed similar)', () => {
		it('should fetch seed similar artists when followedArtists is non-empty', async () => {
			vi.spyOn(globalThis, 'requestAnimationFrame').mockImplementation((cb) => {
				cb(0)
				return 0
			})

			await sut.onFollowFromSearch(makeArtist('f1', 'Followed One'))

			// Now the initial load should call listSimilar (seed) instead of listTop
			;(
				mockArtistClient.listSimilar as ReturnType<typeof vi.fn>
			).mockResolvedValue([makeArtist('s1', 'Seed Similar')])

			await sut.refreshField()

			expect(mockArtistClient.listSimilar).toHaveBeenCalled()
		})
	})

	describe('switch to the Concerts view', () => {
		// The event itself is checked in test/components/artist-bubbles.spec.ts.
		it('ends the frame measurement of the visit and pauses the bubbles', () => {
			;(sut as any).viewChanged('concerts')

			expect(sut.artistBubbles.endFrameMeasurement).toHaveBeenCalledOnce()
			expect(sut.artistBubbles.pause).toHaveBeenCalled()
		})

		it('does not end it when switching back to the bubbles', () => {
			;(sut as any).viewChanged('artists')

			expect(sut.artistBubbles.endFrameMeasurement).not.toHaveBeenCalled()
		})
	})

	describe('visibility change', () => {
		// @spec components/infrastructure/fan/web/route/discovery "Hidden document pauses the simulation"
		it('should pause canvas when document becomes hidden', () => {
			sut.attached()

			Object.defineProperty(document, 'hidden', {
				value: true,
				writable: true,
			})
			document.dispatchEvent(new Event('visibilitychange'))

			expect(sut.artistBubbles.pause).toHaveBeenCalled()

			// Cleanup
			Object.defineProperty(document, 'hidden', {
				value: false,
				writable: true,
			})
			sut.detaching()
		})

		// @spec components/infrastructure/fan/web/route/discovery "Hidden document pauses the simulation"
		it('should resume canvas when document becomes visible and not in search mode', () => {
			sut.attached()
			sut.search.isSearchMode = false

			Object.defineProperty(document, 'hidden', {
				value: false,
				writable: true,
			})
			document.dispatchEvent(new Event('visibilitychange'))

			expect(sut.artistBubbles.resume).toHaveBeenCalled()
			sut.detaching()
		})

		it('should NOT resume canvas when document becomes visible but in search mode', () => {
			sut.attached()
			sut.search.isSearchMode = true

			Object.defineProperty(document, 'hidden', {
				value: false,
				writable: true,
			})
			document.dispatchEvent(new Event('visibilitychange'))

			expect(sut.artistBubbles.resume).not.toHaveBeenCalled()
			sut.detaching()
		})
	})

	describe('followedCount', () => {
		it('should always read from followService.followedCount', async () => {
			;(mockFollowClient as { followedCount: number }).followedCount = 5
			expect(sut.followedCount).toBe(5)
		})

		it('should reflect follow calls', async () => {
			vi.spyOn(globalThis, 'requestAnimationFrame').mockImplementation((cb) => {
				cb(0)
				return 0
			})

			await sut.onFollowFromSearch(makeArtist('a1', 'A'))
			await sut.onFollowFromSearch(makeArtist('a2', 'B'))

			expect(sut.followedCount).toBe(2)
		})
	})

	describe('onboarding progress', () => {
		beforeEach(() => {
			mockOnboarding.isOnboarding = true
			// The store counts each artist whose lookup found a concert.
			;(
				mockConcert.addArtistWithConcerts as ReturnType<typeof vi.fn>
			).mockImplementation(() => {
				;(
					mockConcert as { artistsWithConcertsCount: number }
				).artistsWithConcertsCount += 1
			})
		})

		async function follow(id: string, concerts: number): Promise<void> {
			;(
				mockConcert.listByArtist as ReturnType<typeof vi.fn>
			).mockResolvedValueOnce(
				Array.from({ length: concerts }, (_, i) => ({ id: `${id}-c${i}` })),
			)
			await sut.onArtistSelected(
				new CustomEvent('artist-selected', {
					detail: { artist: makeArtist(id, id), position: { x: 0, y: 0 } },
				}),
			)
			await vi.runAllTimersAsync()
		}

		const percent = () => Math.round(sut.readiness * 100)

		// @spec components/infrastructure/fan/web/route/discovery "Follow without a found concert"
		it('shows 20 percent after a follow whose lookup finds no concert', async () => {
			await follow('a1', 0)
			expect(percent()).toBe(20)
		})

		// @spec components/infrastructure/fan/web/route/discovery "Follow with a found concert"
		it('shows 20 percent after the follow and 33 percent once the lookup returns', async () => {
			let answer: (v: unknown[]) => void = () => {}
			;(
				mockConcert.listByArtist as ReturnType<typeof vi.fn>
			).mockReturnValueOnce(
				new Promise((r) => {
					answer = r
				}),
			)
			await sut.onArtistSelected(
				new CustomEvent('artist-selected', {
					detail: { artist: makeArtist('a1', 'A'), position: { x: 0, y: 0 } },
				}),
			)
			expect(percent()).toBe(20)

			answer([{ id: 'c1' }, { id: 'c2' }])
			await vi.runAllTimersAsync()

			expect(percent()).toBe(33)
		})

		// @spec components/infrastructure/fan/web/route/discovery "Every follow advances the progress"
		it('moves from 67 to 87 percent when a follow without a concert follows two with', async () => {
			await follow('a1', 1)
			await follow('a2', 3)
			expect(percent()).toBe(67)

			await follow('a3', 0)

			expect(percent()).toBe(87)
		})

		it('is ready after 5 follows whose lookups find no concert', async () => {
			for (const id of ['a1', 'a2', 'a3', 'a4']) await follow(id, 0)
			expect(sut.readiness).toBeLessThan(1)

			await follow('a5', 0)

			expect(sut.readiness).toBe(1)
		})

		it('is ready after 3 follows whose lookups each find a concert, with no spotlight', async () => {
			for (const id of ['a1', 'a2', 'a3']) await follow(id, 2)

			expect(sut.readiness).toBe(1)
			expect(sut.showProgress).toBe(true)
			// No coach mark is published or driven from Discovery.
			expect(
				(sut as unknown as Record<string, unknown>).coachMark,
			).toBeUndefined()
		})

		// @spec components/infrastructure/fan/web/route/discovery "Initial page load with existing guest data"
		it('reflects the follows a guest restores on entry, ready at 5', async () => {
			const restored = ['g1', 'g2', 'g3'].map((id) => makeArtist(id, id))
			keepGuestFollows(restored)

			sut.loading()
			await vi.runAllTimersAsync()

			expect(sut.followedCount).toBe(3)
			expect(percent()).toBe(60)

			// Five stored follows reach ready without a further follow.
			const ready = ['h1', 'h2', 'h3', 'h4', 'h5'].map((id) =>
				makeArtist(id, id),
			)
			mockFollowClient.followedArtists = []
			;(mockFollowClient.followedIds as Set<string>).clear()
			keepGuestFollows(ready)
			sut.loading()
			await vi.runAllTimersAsync()

			expect(sut.readiness).toBe(1)
			expect(mockFollowClient.follow).not.toHaveBeenCalled()
		})

		/**
		 * The route mounted with a bare template, so its `@watch` runs as in
		 * the app; the canvas and the rest of the screen are left out.
		 */
		async function mountRoute({
			headerSlot = true,
			progress = false,
		}: {
			headerSlot?: boolean
			/**
			 * Render the header progress as discovery-route.html does (the line
			 * test/routes/discovery-layout.node.spec.ts pins), into a header
			 * slot, with the app's Japanese catalog.
			 */
			progress?: boolean
		} = {}): Promise<{
			vm: InstanceType<typeof DiscoveryRoute>
			stop: () => Promise<void>
		}> {
			const Mounted = CustomElement.define(
				{
					name: 'mounted-discovery-route',
					template: progress
						? `<span class="page-header-trailing" ref="headerSlot.element"></span>
							<onboarding-progress
								if.bind="showProgress && headerSlot.element"
								portal="target.bind: headerSlot.element"
								value.bind="readiness"
							></onboarding-progress>`
						: '<div></div>',
				},
				DiscoveryRoute,
			)
			const i18n = progress
				? [
						I18nConfiguration.customize((options) => {
							options.initOptions = {
								lng: 'ja',
								resources: { ja: { translation: ja } },
							}
						}),
						OnboardingProgress,
						SvgIcon,
					]
				: [Registration.instance(I18N, createMockI18n())]
			const fixture = await createFixture
				.html('<mounted-discovery-route></mounted-discovery-route>')
				.deps(
					Mounted,
					Registration.instance(mockIArtistStore, mockArtistClient),
					Registration.instance(mockIFollowStore, mockFollowClient),
					Registration.instance(mockIConcertStore, mockConcert),
					Registration.instance(IEventAggregator, mockEa),
					Registration.instance(mockIRouter, mockRouter),
					Registration.instance(mockIOnboardingService, mockOnboarding),
					Registration.instance(mockIAuthService, mockAuth),
					Registration.instance(mockIGuideService, mockGuide),
					Registration.instance(mockIUserStore, mockUserStore),
					Registration.instance(IAnalyticsService, mockAnalytics),
					...i18n,
					Registration.instance(IAppConfig, createMockAppConfig()),
					Registration.instance(
						IErrorBoundaryService,
						createMockErrorBoundary(),
					),
				)
				.build().started
			const vm = CustomElement.for(
				fixture.appHost.querySelector('mounted-discovery-route') as HTMLElement,
			).viewModel as InstanceType<typeof DiscoveryRoute>
			vm.artistBubbles = sut.artistBubbles
			// The shell's page header publishes its slot while it is on screen.
			if (!progress) {
				vm.headerSlot.element = headerSlot
					? document.createElement('span')
					: null
			}
			await tasksSettled()
			return { vm, stop: () => fixture.stop(true) as Promise<void> }
		}

		async function followOn(
			vm: InstanceType<typeof DiscoveryRoute>,
			id: string,
			concerts: number,
		): Promise<void> {
			;(
				mockConcert.listByArtist as ReturnType<typeof vi.fn>
			).mockResolvedValueOnce(
				Array.from({ length: concerts }, (_, i) => ({ id: `${id}-c${i}` })),
			)
			await vm.onArtistSelected(
				new CustomEvent('artist-selected', {
					detail: { artist: makeArtist(id, id), position: { x: 0, y: 0 } },
				}),
			)
			await vi.runAllTimersAsync()
			await tasksSettled()
		}

		/** The 「完成しました！」 link rendered in the header slot, if any. */
		function readyLink(): HTMLAnchorElement | null {
			const link = document.querySelector<HTMLAnchorElement>(
				'.page-header-trailing onboarding-progress a',
			)
			return link?.textContent?.includes('完成しました！') ? link : null
		}

		/** The progress ring, while the timetable is not ready. */
		function progressBar(): Element | null {
			return document.querySelector(
				'.page-header-trailing onboarding-progress [role="progressbar"]',
			)
		}

		// @spec components/infrastructure/fan/web/route/discovery "Ready by follows alone"
		it('renders the 「完成しました！」 link after 5 follows whose lookups find no concert', async () => {
			const { vm, stop } = await mountRoute({ progress: true })
			for (const id of ['a1', 'a2', 'a3', 'a4']) await followOn(vm, id, 0)
			expect(readyLink()).toBeNull()
			expect(progressBar()?.getAttribute('aria-valuenow')).toBe('80')

			await followOn(vm, 'a5', 0)

			expect(readyLink()?.getAttribute('href')).toBe('/timetable')
			expect(progressBar()).toBeNull()
			await stop()
		})

		// @spec components/infrastructure/fan/web/route/discovery "Ready by found concerts"
		// @spec components/infrastructure/fan/web/route/discovery "Ready timetable is offered without a spotlight"
		it('renders the 「完成しました！」 link after 3 follows with found concerts, with no spotlight', async () => {
			const { vm, stop } = await mountRoute({ progress: true })
			for (const id of ['a1', 'a2']) await followOn(vm, id, 1)
			expect(readyLink()).toBeNull()

			await followOn(vm, 'a3', 2)

			expect(readyLink()?.getAttribute('href')).toBe('/timetable')
			// No coach mark on the bottom navigation.
			expect(document.querySelector('coach-mark')).toBeNull()
			await stop()
		})

		// @spec components/infrastructure/fan/web/route/discovery "Already ready when Discovery opens"
		it('renders the 「完成しました！」 link once the stored follows and their lookups are restored', async () => {
			// Three stored follows, each with a concert in the catalog: ready only
			// once the lookups made on entry have answered.
			const restored = ['g1', 'g2', 'g3'].map((id) => makeArtist(id, id))
			keepGuestFollows(restored)
			;(mockConcert.listByArtist as ReturnType<typeof vi.fn>).mockResolvedValue(
				[{ id: 'c1' }],
			)
			const { vm, stop } = await mountRoute({ progress: true })

			vm.loading()
			await vi.runAllTimersAsync()
			await tasksSettled()

			expect(mockConcert.listByArtist).toHaveBeenCalledTimes(3)
			expect(readyLink()?.getAttribute('href')).toBe('/timetable')
			expect(mockFollowClient.follow).not.toHaveBeenCalled()
			await stop()
		})

		function readyEvents(): unknown[][] {
			return mockAnalytics.capture.mock.calls.filter(
				([name]) => name === Events.OnboardingTimetableReady,
			)
		}

		// @spec components/infrastructure/fan/web/route/discovery "Timetable becomes ready"
		it('reports the ready timetable once per visit when the row becomes ready', async () => {
			const { vm, stop } = await mountRoute()
			for (const id of ['a1', 'a2', 'a3']) await followOn(vm, id, 1)
			await followOn(vm, 'a4', 1)

			expect(readyEvents()).toEqual([
				[
					Events.OnboardingTimetableReady,
					{ followed_count: 3, artists_with_concerts_count: 3 },
				],
			])
			await stop()
		})

		it('reports the ready timetable only once the header slot exists for the link', async () => {
			const { vm, stop } = await mountRoute({ headerSlot: false })
			for (const id of ['a1', 'a2', 'a3']) await followOn(vm, id, 1)

			expect(readyEvents()).toEqual([])

			vm.headerSlot.element = document.createElement('span')
			await tasksSettled()

			expect(readyEvents()).toHaveLength(1)
			await stop()
		})

		// @spec components/infrastructure/fan/web/route/discovery "Ready while searching"
		it('reports the ready timetable only once the search closes', async () => {
			const { vm, stop } = await mountRoute()
			vm.search.searchQuery = 'vau'
			for (const id of ['a1', 'a2', 'a3']) await followOn(vm, id, 1)

			expect(readyEvents()).toEqual([])

			vm.search.clearSearch()
			await tasksSettled()

			expect(readyEvents()).toHaveLength(1)
			await stop()
		})

		// @spec components/infrastructure/fan/web/route/discovery "Header progress shown again in the same visit"
		it('does not report the ready timetable again when the link returns after a search', async () => {
			const { vm, stop } = await mountRoute({ progress: true })
			for (const id of ['a1', 'a2', 'a3']) await followOn(vm, id, 1)
			expect(readyLink()).not.toBeNull()
			expect(readyEvents()).toHaveLength(1)

			vm.search.searchQuery = 'vau'
			await tasksSettled()
			expect(readyLink()).toBeNull()

			vm.search.clearSearch()
			await tasksSettled()

			expect(readyLink()).not.toBeNull()
			expect(readyEvents()).toHaveLength(1)
			await stop()
		})

		it('reports the ready timetable once per visit, with the two counts', async () => {
			const route = sut as unknown as {
				onTimetableReadyChanged(ready: boolean): void
			}
			for (const id of ['a1', 'a2', 'a3']) await follow(id, 1)

			route.onTimetableReadyChanged(sut.isOnboarding && sut.readiness >= 1)
			route.onTimetableReadyChanged(true)

			expect(
				mockAnalytics.capture.mock.calls.filter(
					([name]) => name === Events.OnboardingTimetableReady,
				),
			).toEqual([
				[
					Events.OnboardingTimetableReady,
					{ followed_count: 3, artists_with_concerts_count: 3 },
				],
			])
		})

		it('reports nothing before the timetable is ready', async () => {
			const route = sut as unknown as {
				onTimetableReadyChanged(ready: boolean): void
			}
			await follow('a1', 0)

			route.onTimetableReadyChanged(sut.isOnboarding && sut.readiness >= 1)

			expect(
				mockAnalytics.capture.mock.calls.filter(
					([name]) => name === Events.OnboardingTimetableReady,
				),
			).toEqual([])
		})

		// @spec components/infrastructure/fan/web/route/discovery "Onboarding complete"
		it('is not shown once onboarding is complete', () => {
			mockOnboarding.isOnboarding = false
			expect(sut.showProgress).toBe(false)
		})

		// Where it shows (the page header) is checked by
		// discovery-header-progress.fixture.spec.ts and discovery-layout.node.spec.ts.
		it('is shown while onboarding', () => {
			expect(sut.showProgress).toBe(true)
		})
	})

	describe('bubble field', () => {
		it('reflects the artists loaded by the field owner', async () => {
			;(mockArtistClient.listTop as ReturnType<typeof vi.fn>).mockResolvedValue(
				[makeArtist('a1', 'Field Artist')],
			)

			await sut.refreshField()

			expect(sut.bubbleStore.field).toHaveLength(1)
			expect(sut.bubbleStore.field[0].name).toBe('Field Artist')
		})
	})

	describe('onboarding snack notification', () => {
		it.each([{ isOnboarding: true }, { isOnboarding: false }])(
			'publishes no Snack on arrival (onboarding: $isOnboarding)',
			({ isOnboarding }) => {
				mockOnboarding.isOnboarding = isOnboarding

				sut.attached()

				const snackCalls = (
					mockEa.publish as ReturnType<typeof vi.fn>
				).mock.calls.filter(([arg]: [unknown]) => arg instanceof Snack)
				expect(snackCalls).toHaveLength(0)
				sut.detaching()
			},
		)
	})

	describe('loading() — single-cache re-entry paint', () => {
		it('shows ghost bubbles on a cold visit (empty field owner)', () => {
			sut.loading()

			// Ghost bubbles are all isGhost: true — none of the field artists have real names.
			const field = sut.bubbleStore.field
			expect(field.length).toBe(50)
			expect(field.every((a) => a.isGhost === true)).toBe(true)
		})

		// @spec components/infrastructure/fan/web/route/discovery "Re-entry paints cached artists instantly"
		// @spec components/infrastructure/fan/web/route/discovery "Tab reactivation"
		it('re-uses the persisted field on re-entry (no ghosts) and re-applies invariants', async () => {
			// Warm the field owner (the singleton IS the cache).
			;(mockArtistClient.listTop as ReturnType<typeof vi.fn>).mockResolvedValue(
				[
					{ id: 'a1', name: 'YOASOBI', mbid: '' },
					{ id: 'a2', name: 'Ado', mbid: '' },
				],
			)
			await sut.refreshField()

			// Re-entry: the persisted field is re-applied (real artists, no ghosts).
			sut.loading()

			const field = sut.bubbleStore.field
			expect(field.map((a) => a.id)).toEqual(['a1', 'a2'])
			expect(field.every((a) => !a.isGhost)).toBe(true)
		})

		it('holds the loaded field in the owner (no second cache) after refreshField', async () => {
			;(mockArtistClient.listTop as ReturnType<typeof vi.fn>).mockResolvedValue(
				[{ id: 'a1', name: 'YOASOBI', mbid: '' }],
			)

			await sut.refreshField()

			expect(sut.bubbleStore.field.map((a) => a.id)).toEqual(['a1'])
		})
	})

	describe('screen reader status', () => {
		it('does not count ghost placeholders as available artists', async () => {
			let answer: (v: Artist[]) => void = () => {}
			;(mockArtistClient.listTop as ReturnType<typeof vi.fn>).mockReturnValue(
				new Promise<Artist[]>((r) => {
					answer = r
				}),
			)

			sut.loading()
			expect(sut.srStatusText).toContain('discovery.srArtistsAvailable count=0')

			answer([makeArtist('a1', 'One'), makeArtist('a2', 'Two')])
			await vi.runAllTimersAsync()
			expect(sut.srStatusText).toContain('discovery.srArtistsAvailable count=2')
		})
	})

	describe('cold-load reveal timing', () => {
		function revealMark(
			mark: 'ghosts' | 'first-name' | 'all-names',
			time: number,
		): CustomEvent<{ mark: typeof mark; time: number }> {
			return new CustomEvent('reveal-mark', { detail: { mark, time } })
		}

		function navigationAt(url: string): void {
			vi.spyOn(performance, 'getEntriesByType').mockReturnValue([
				{ name: url } as PerformanceEntry,
			])
		}

		function revealAll(times: [number, number, number]): void {
			sut.onRevealMark(revealMark('ghosts', times[0]))
			sut.onRevealMark(revealMark('first-name', times[1]))
			sut.onRevealMark(revealMark('all-names', times[2]))
		}

		/** Whether the shell's start-up work may run: no screen holds the gate. */
		async function startUpOpen(): Promise<boolean> {
			const gate = (sut as unknown as { startUp: StartUpGate }).startUp
			let open = false
			void gate.whenOpen().then(() => {
				open = true
			})
			await Promise.resolve()
			return open
		}

		it('keeps the other screens from loading until the cold reveal is over', async () => {
			navigationAt(window.location.href)
			sut.loading()
			await vi.advanceTimersByTimeAsync(1000)

			expect(await startUpOpen()).toBe(false)
			revealAll([120, 900, 1500])
			// Every name is shown, but the bubbles are still settling.
			expect(await startUpOpen()).toBe(false)
			await vi.advanceTimersByTimeAsync(ENTRANCE_TOTAL_MS)
			expect(await startUpOpen()).toBe(true)
		})

		it('lets the other screens load when the cold visit is left before its reveal', async () => {
			navigationAt(window.location.href)
			sut.loading()
			await vi.advanceTimersByTimeAsync(1000)
			expect(await startUpOpen()).toBe(false)

			sut.detaching()

			expect(await startUpOpen()).toBe(true)
		})

		it('lets the other screens load when the field cannot be read', async () => {
			navigationAt(window.location.href)
			;(mockArtistClient.listTop as ReturnType<typeof vi.fn>).mockRejectedValue(
				new Error('offline'),
			)

			sut.loading()
			await vi.runAllTimersAsync()

			expect(await startUpOpen()).toBe(true)
		})

		it('lets the other screens load when a reveal never ends, after the ceiling', async () => {
			navigationAt(window.location.href)
			sut.loading()
			await vi.advanceTimersByTimeAsync(1000)
			expect(await startUpOpen()).toBe(false)

			await vi.advanceTimersByTimeAsync(10_000)

			expect(await startUpOpen()).toBe(true)
		})

		it('holds nothing on a re-entry, which draws its field in place', async () => {
			navigationAt(window.location.href)
			sut.loading()
			await vi.runAllTimersAsync()
			revealAll([120, 900, 1500])
			sut.detaching()

			sut.loading()
			await vi.runAllTimersAsync()

			expect(await startUpOpen()).toBe(true)
		})

		// @spec components/infrastructure/fan/web/route/discovery "Cold visit with followed artists"
		it('sends one event with the seed-similar path, seed count, entry and timings', async () => {
			navigationAt(window.location.href)
			simulateFollow(mockFollowClient, makeArtist('f1', 'One'))
			simulateFollow(mockFollowClient, makeArtist('f2', 'Two'))
			;(
				mockArtistClient.listSimilar as ReturnType<typeof vi.fn>
			).mockResolvedValue([makeArtist('s1', 'Similar')])

			sut.loading()
			await vi.runAllTimersAsync()
			revealAll([120.4, 900, 1500.6])
			// Marks after the reveal completed do not send a second event.
			sut.onRevealMark(revealMark('all-names', 2000))

			expect(mockAnalytics.capture).toHaveBeenCalledTimes(1)
			expect(mockAnalytics.capture).toHaveBeenCalledWith(
				'perf.discovery_reveal',
				{
					entry: 'page_load',
					path: 'seed_similar',
					seed_count: 2,
					ghosts_ms: 120,
					first_name_ms: 900,
					all_names_ms: 1501,
				},
			)
		})

		it('measures an in-app entry from the route loading, on the top path', async () => {
			navigationAt(`${window.location.origin}/some-other-page`)
			vi.spyOn(performance, 'now').mockReturnValue(1000)

			sut.loading()
			await vi.runAllTimersAsync()
			revealAll([1100, 1400, 1800])

			expect(mockAnalytics.capture).toHaveBeenCalledWith(
				'perf.discovery_reveal',
				{
					entry: 'in_app',
					path: 'top',
					seed_count: 0,
					ghosts_ms: 100,
					first_name_ms: 400,
					all_names_ms: 800,
				},
			)
		})

		// @spec components/infrastructure/fan/web/route/discovery "Artists arrive before a ghost is drawn"
		it('sends the event when the first frame already shows every name', async () => {
			navigationAt(window.location.href)

			sut.loading()
			await vi.runAllTimersAsync()
			revealAll([7000, 7000, 7000])

			expect(mockAnalytics.capture).toHaveBeenCalledWith(
				'perf.discovery_reveal',
				expect.objectContaining({
					ghosts_ms: 7000,
					first_name_ms: 7000,
					all_names_ms: 7000,
				}),
			)
		})

		// @spec components/infrastructure/fan/web/route/discovery "First field starts with artists"
		// @spec components/infrastructure/fan/web/route/discovery "Re-entry"
		it('tells the canvas whether the field is shown for the first time', () => {
			sut.loading()
			expect(sut.firstFieldDisplay).toBe(true)
			sut.detaching()

			sut.loading()
			expect(sut.firstFieldDisplay).toBe(false)
		})

		// @spec components/infrastructure/fan/web/route/discovery "Re-entry"
		it('sends nothing when a re-entry paints the cached field', async () => {
			;(mockArtistClient.listTop as ReturnType<typeof vi.fn>).mockResolvedValue(
				[makeArtist('a1', 'YOASOBI')],
			)
			await sut.refreshField()
			sut.loading() // the first visit
			await vi.runAllTimersAsync()
			sut.detaching()

			sut.loading() // the re-entry
			await vi.runAllTimersAsync()
			revealAll([100, 200, 300])

			expect(mockAnalytics.capture).not.toHaveBeenCalled()
		})

		// @spec components/infrastructure/fan/web/route/discovery "Leaving before the reveal completes"
		it('sends nothing when the fan leaves before every bubble shows a name', async () => {
			sut.loading()
			await vi.runAllTimersAsync()
			sut.onRevealMark(revealMark('ghosts', 100))
			sut.onRevealMark(revealMark('first-name', 200))

			sut.detaching()
			sut.onRevealMark(revealMark('all-names', 300))

			expect(mockAnalytics.capture).not.toHaveBeenCalled()
		})

		describe('field paused before the reveal completes', () => {
			function setHidden(hidden: boolean): void {
				Object.defineProperty(document, 'hidden', {
					value: hidden,
					writable: true,
				})
			}

			function routeTo(query = ''): never {
				return { queryParams: new URLSearchParams(query) } as never
			}

			afterEach(() => {
				setHidden(false)
				sut.detaching()
			})

			// @spec components/infrastructure/fan/web/route/discovery "Field paused before the reveal completes"
			it('sends nothing when Discovery opens in a hidden page', async () => {
				setHidden(true)
				sut.loading()
				sut.attached()
				await vi.runAllTimersAsync()

				setHidden(false)
				document.dispatchEvent(new Event('visibilitychange'))
				revealAll([100, 200, 300])

				expect(sut.artistBubbles.resume).toHaveBeenCalled()
				expect(mockAnalytics.capture).not.toHaveBeenCalled()
			})

			// @spec components/infrastructure/fan/web/route/discovery "Field paused before the reveal completes"
			it('sends nothing when the page is hidden during the reveal', async () => {
				sut.loading()
				sut.attached()
				await vi.runAllTimersAsync()
				sut.onRevealMark(revealMark('ghosts', 100))

				setHidden(true)
				document.dispatchEvent(new Event('visibilitychange'))
				setHidden(false)
				document.dispatchEvent(new Event('visibilitychange'))
				sut.onRevealMark(revealMark('first-name', 50_000))
				sut.onRevealMark(revealMark('all-names', 50_100))

				expect(mockAnalytics.capture).not.toHaveBeenCalled()
			})

			// @spec components/infrastructure/fan/web/route/discovery "Field paused before the reveal completes"
			it('sends nothing when Discovery opens on the Concerts view', async () => {
				sut.loading(undefined, routeTo('view=concerts'))
				sut.attached()
				await vi.runAllTimersAsync()

				sut.switchView()
				expect(sut.view).toBe('artists')
				revealAll([100, 200, 300])

				expect(mockAnalytics.capture).not.toHaveBeenCalled()
			})

			// @spec components/infrastructure/fan/web/route/discovery "Field paused before the reveal completes"
			it('sends nothing when the fan switches to the Concerts view during the reveal', async () => {
				sut.loading(undefined, routeTo())
				sut.attached()
				await vi.runAllTimersAsync()
				sut.onRevealMark(revealMark('ghosts', 100))

				sut.switchView()
				expect(sut.view).toBe('concerts')
				await swapDone(sut)
				sut.switchView()
				expect(sut.view).toBe('artists')
				sut.onRevealMark(revealMark('first-name', 5000))
				sut.onRevealMark(revealMark('all-names', 5100))

				expect(mockAnalytics.capture).not.toHaveBeenCalled()
			})

			// @spec components/infrastructure/fan/web/route/discovery "Field paused before the reveal completes"
			it('sends nothing when the fan enters search mode during the reveal', async () => {
				sut.loading()
				sut.attached()
				await vi.runAllTimersAsync()
				sut.onRevealMark(revealMark('ghosts', 100))

				sut.search.searchQuery = 'vau'
				expect(sut.search.isSearchMode).toBe(true)
				sut.search.searchQuery = ''
				expect(sut.search.isSearchMode).toBe(false)
				sut.onRevealMark(revealMark('first-name', 5000))
				sut.onRevealMark(revealMark('all-names', 5100))

				expect(mockAnalytics.capture).not.toHaveBeenCalledWith(
					'perf.discovery_reveal',
					expect.anything(),
				)
			})
		})
	})

	describe('launcher actions per view', () => {
		const ACTION_MENU = 'components/infrastructure/fan/web/global/action-menu'
		const routeTo = (query = '') =>
			({ queryParams: new URLSearchParams(query) }) as never
		const ids = () => mockFab.actions.map((a) => a.id)

		it(`@spec ${ACTION_MENU} "Discovery contributes its actions per view"`, () => {
			sut.loading(undefined, routeTo('view=concerts'))
			sut.attached()
			// The filter first: closest to the FAB.
			expect(ids()).toEqual(['filter', 'help'])
			sut.detaching()

			const bubbles = buildSut()
			bubbles.loading(undefined, routeTo())
			bubbles.attached()
			expect(ids()).toEqual(['help'])
			bubbles.detaching()
		})

		it(`@spec ${ACTION_MENU} "Switching Discovery's view replaces its actions"`, async () => {
			sut.loading(undefined, routeTo('view=concerts'))
			sut.attached()
			sut.switchView()
			// @ts-expect-error -- the @observable change callback, as Aurelia calls it
			sut.viewChanged('artists')
			expect(ids()).toEqual(['help'])
			await swapDone(sut)
			sut.switchView()
			// @ts-expect-error -- the @observable change callback, as Aurelia calls it
			sut.viewChanged('concerts')
			expect(ids()).toEqual(['filter', 'help'])
			// Each switch replaces the set registered by the same owner.
			for (const call of mockFab.register.mock.calls) {
				expect(call[0]).toBe(sut)
			}
			sut.detaching()
		})

		it('opens the Concerts view filter sheet from the filter item', () => {
			sut.loading(undefined, routeTo('view=concerts'))
			sut.attached()
			const openFilters = vi.fn()
			sut.discoveryConcerts = { openFilters } as never
			mockFab.actions[0].invoke()
			expect(openFilters).toHaveBeenCalledOnce()
			sut.detaching()
		})

		it(`@spec components/infrastructure/fan/web/route/discovery "Filter item shows its active state"`, () => {
			sut.loading(undefined, routeTo('view=concerts'))
			sut.attached()
			const isOn = () => mockFab.actions[0].isOn?.()
			// The fan's home area and 7日以内: default.
			expect(isOn()).toBe(false)
			sut.concertsVisit.datePreset = 'weekend'
			expect(isOn()).toBe(true)
			sut.concertsVisit.datePreset = 'week'
			sut.concertsVisit.areaCode = 'JP-27'
			expect(isOn()).toBe(true)
			// An override equal to the home area reads as the default.
			sut.concertsVisit.areaCode = 'JP-13'
			expect(isOn()).toBe(false)
			// A custom range is not the default period.
			sut.concertsVisit.datePreset = null
			expect(isOn()).toBe(true)
			sut.detaching()
		})
	})

	describe('view: artist bubbles or the Concerts view', () => {
		function routeTo(query = '') {
			return { queryParams: new URLSearchParams(query) } as never
		}
		const ids = () => mockFab.actions.map((a) => a.id)

		function setHidden(hidden: boolean) {
			Object.defineProperty(document, 'hidden', {
				value: hidden,
				writable: true,
			})
		}

		afterEach(() => setHidden(false))

		// @spec components/infrastructure/fan/web/route/discovery "Link to the Concerts view"
		it('opens on the Concerts view from /discovery?view=concerts, at any onboarding state', async () => {
			expect(await sut.canLoad(undefined, routeTo('view=concerts'))).toBe(true)
			sut.loading(undefined, routeTo('view=concerts'))
			expect(sut.view).toBe('concerts')

			mockOnboarding.isOnboarding = true
			const onboarding = buildSut()
			onboarding.loading(undefined, routeTo('view=concerts'))
			expect(onboarding.view).toBe('concerts')
			onboarding.attached()
			expect(onboarding.artistBubbles.pause).toHaveBeenCalled()
			onboarding.detaching()
		})

		// @spec components/infrastructure/fan/web/route/discovery "Switching rewrites the address"
		it('rewrites the address in place on each switch, adding no history entry', async () => {
			sut.loading(undefined, routeTo())
			expect(sut.view).toBe('artists')

			sut.switchView()
			expect(sut.view).toBe('concerts')
			expect(mockHistory.replaceState).toHaveBeenLastCalledWith(
				null,
				'',
				'/discovery?view=concerts',
			)

			await swapDone(sut)
			sut.switchView()
			expect(sut.view).toBe('artists')
			expect(mockHistory.replaceState).toHaveBeenLastCalledWith(
				null,
				'',
				'/discovery',
			)
			expect(mockHistory.pushState).not.toHaveBeenCalled()
		})

		// @spec components/infrastructure/fan/web/route/discovery "The last view is remembered"
		it('opens on the view the fan left on this device', () => {
			sut.loading(undefined, routeTo())
			sut.switchView()
			expect(localStorage.getItem('discovery.view')).toBe('concerts')

			// Later, from the bottom navigation (no query): a new route instance.
			const later = buildSut()
			later.loading(undefined, routeTo())
			expect(later.view).toBe('concerts')
			// The address names the view it opened on.
			later.attached()
			expect(mockHistory.replaceState).toHaveBeenLastCalledWith(
				null,
				'',
				'/discovery?view=concerts',
			)
			later.detaching()
		})

		// @spec components/infrastructure/fan/web/route/discovery "Onboarding opens on the artist bubbles"
		it('opens a signed-in fan in onboarding on the bubbles, whatever was used last', () => {
			localStorage.setItem('discovery.view', 'concerts')
			mockOnboarding.isOnboarding = true
			const onboarding = buildSut()
			onboarding.loading(undefined, routeTo())
			expect(onboarding.view).toBe('artists')
		})

		// @spec components/infrastructure/fan/web/route/discovery "The device keeps nothing"
		it('opens on the bubbles when the storage cannot be read or written', () => {
			const denied = () => {
				throw new DOMException('denied', 'SecurityError')
			}
			const read = vi.spyOn(localStorage, 'getItem').mockImplementation(denied)
			const write = vi.spyOn(localStorage, 'setItem').mockImplementation(denied)
			try {
				sut.loading(undefined, routeTo())
				expect(sut.view).toBe('artists')
				expect(() => sut.switchView()).not.toThrow()
				expect(sut.view).toBe('concerts')
			} finally {
				read.mockRestore()
				write.mockRestore()
			}
		})

		// @spec components/infrastructure/fan/web/route/discovery "Concerts view pauses the simulation"
		it('pauses the bubbles on the Concerts view and resumes them on the way back', async () => {
			sut.loading(undefined, routeTo())
			sut.attached()
			const canvas = sut.artistBubbles as unknown as {
				pause: ReturnType<typeof vi.fn>
				resume: ReturnType<typeof vi.fn>
			}

			sut.switchView()
			expect(canvas.pause).toHaveBeenCalledOnce()
			expect(canvas.resume).not.toHaveBeenCalled()

			// Back while the document is visible: the bubbles run again.
			await swapDone(sut)
			sut.switchView()
			expect(canvas.resume).toHaveBeenCalledOnce()

			// A visibility change on the Concerts view keeps them paused.
			await swapDone(sut)
			sut.switchView()
			setHidden(false)
			document.dispatchEvent(new Event('visibilitychange'))
			expect(canvas.resume).toHaveBeenCalledOnce()

			// Back while the document is hidden: they stay paused.
			setHidden(true)
			await swapDone(sut)
			sut.switchView()
			expect(canvas.resume).toHaveBeenCalledOnce()
			sut.detaching()
		})

		// @spec components/infrastructure/fan/web/route/discovery "Concerts view pauses the simulation"
		it('does not resume the bubbles under search mode', () => {
			sut.loading(undefined, routeTo('view=concerts'))
			sut.search.isSearchMode = true
			sut.switchView()
			expect(sut.artistBubbles.resume).not.toHaveBeenCalled()
		})

		// @spec components/infrastructure/fan/web/route/discovery "The bubble field is kept while the Concerts view is shown"
		it('keeps the bubble field and the follows across a switch and back', async () => {
			;(mockArtistClient.listTop as ReturnType<typeof vi.fn>).mockResolvedValue(
				[makeArtist('a1', 'Artist One'), makeArtist('a2', 'Artist Two')],
			)
			sut.loading(undefined, routeTo())
			await sut.refreshField()
			simulateFollow(mockFollowClient, makeArtist('f1', 'Followed'))
			const field = sut.bubbleStore.field.map((a) => a.id)

			sut.switchView()
			sut.switchView()

			expect(sut.bubbleStore.field.map((a) => a.id)).toEqual(field)
			expect(sut.followedIds.has('f1')).toBe(true)
		})

		it('keeps the Concerts view visit across switches within a visit', () => {
			sut.loading(undefined, routeTo())
			const visit = sut.concertsVisit
			visit.areaCode = 'JP-43'
			sut.switchView()
			sut.switchView()
			expect(sut.concertsVisit).toBe(visit)
			expect(buildSut().concertsVisit.areaCode).toBeNull()
		})

		it('ignores a tap while the previous swap is still revealing', () => {
			let finish: () => void = () => {}
			const start = vi.fn((cb: () => void) => {
				cb()
				return {
					ready: Promise.resolve(),
					finished: new Promise<void>((r) => {
						finish = r
					}),
				}
			})
			const original = document.startViewTransition
			Object.assign(document, { startViewTransition: start })
			try {
				sut.loading(undefined, routeTo())
				sut.switchView()
				expect(sut.view).toBe('concerts')
				expect(sut.revealing).toBe(true)

				// A second tap during the reveal changes nothing.
				sut.switchView()
				expect(start).toHaveBeenCalledOnce()
				expect(sut.view).toBe('concerts')
				finish()
			} finally {
				Object.assign(document, { startViewTransition: original })
			}
		})

		// @spec components/infrastructure/fan/web/route/discovery "A guest follows a link to the Concerts view"
		// @spec components/infrastructure/fan/web/route/discovery "Guest with no follows"
		// @spec components/infrastructure/fan/web/route/discovery "Area override for unauthenticated user"
		it('opens a guest on the bubbles, whatever the address says, and rewrites it to /discovery', async () => {
			mockAuth.isAuthenticated = false
			const guest = buildSut()
			// The link is sent to /discovery before the route loads.
			expect(await guest.canLoad(undefined, routeTo('view=concerts'))).toBe(
				'discovery',
			)
			expect(await guest.canLoad(undefined, routeTo())).toBe(true)
			// And should it load with the query anyway, the bubbles show.
			guest.loading(undefined, routeTo('view=concerts'))
			guest.attached()

			expect(guest.view).toBe('artists')
			expect(guest.isAuthenticated).toBe(false)
			// No Concerts view: no filter item, no area selector, nothing kept.
			expect(ids()).toEqual(['help'])
			expect(localStorage.getItem('discovery.concertsFilter')).toBeNull()
			guest.detaching()
		})

		it('waits for the session before taking the fan for a guest', async () => {
			let restore: () => void = () => {}
			mockAuth.isAuthenticated = false
			mockAuth.ready = new Promise<void>((r) => {
				restore = r
			})
			const route = buildSut()
			const decided = route.canLoad(undefined, routeTo('view=concerts'))
			// The session restores: the fan is signed in.
			mockAuth.isAuthenticated = true
			restore()
			expect(await decided).toBe(true)
			route.loading(undefined, routeTo('view=concerts'))
			expect(route.view).toBe('concerts')
		})

		// @spec components/infrastructure/fan/web/route/discovery "A guest sees no swap tile"
		it('offers the swap tile to a signed-in fan only', () => {
			// The template renders the tile with if.bind="isAuthenticated".
			expect(sut.isAuthenticated).toBe(true)
			mockAuth.isAuthenticated = false
			expect(buildSut().isAuthenticated).toBe(false)
		})

		it('opens a guest on the bubbles even with the Concerts view kept as last used', () => {
			localStorage.setItem('discovery.view', 'concerts')
			mockAuth.isAuthenticated = false
			const guest = buildSut()
			guest.loading(undefined, routeTo())
			expect(guest.view).toBe('artists')
		})

		it('hides the onboarding progress on the Concerts view', () => {
			mockOnboarding.isOnboarding = true
			const onboarding = buildSut()
			onboarding.loading(undefined, routeTo())
			expect(onboarding.showProgress).toBe(true)
			onboarding.switchView()
			expect(onboarding.showProgress).toBe(false)
		})
	})

	describe('guide moments', () => {
		const SPEC = 'components/infrastructure/fan/web/route/discovery'
		const firstName = { detail: { mark: 'first-name', time: 1 } } as never
		const requested = () => mockGuide.request.mock.calls.map((c) => c[0])

		function open(): InstanceType<typeof DiscoveryRoute> {
			const route = buildSut()
			route.loading(undefined, {
				queryParams: new URLSearchParams(),
			} as never)
			route.attached()
			return route
		}

		it(`@spec ${SPEC} "A new guest opens Discovery"`, () => {
			mockAuth.isAuthenticated = false
			mockOnboarding.isOnboarding = true
			mockOnboarding.isCompleted = false
			const route = open()
			// Not over bubbles that show no name yet.
			expect(mockGuide.request).not.toHaveBeenCalled()

			route.onRevealMark(firstName)
			expect(requested()).toEqual(['discovery.follow'])
			route.detaching()
		})

		it(`@spec ${SPEC} "Onboarding guidance overlay"`, () => {
			// The bubble field's moment guides a fan in onboarding; help stays
			// closed (page-help has no auto-open) and the header progress shows.
			mockAuth.isAuthenticated = false
			mockOnboarding.isOnboarding = true
			const route = buildSut()
			// The page-help sheet the template refers to.
			const help = { open: vi.fn() }
			route.pageHelp = help as never
			route.loading(undefined, { queryParams: new URLSearchParams() } as never)
			route.attached()
			route.onRevealMark(firstName)
			expect(requested()).toEqual(['discovery.follow'])
			expect(route.showProgress).toBe(true)
			expect(help.open).not.toHaveBeenCalled()
			route.detaching()
		})

		it(`@spec ${SPEC} "Follow from search"`, async () => {
			mockAuth.isAuthenticated = false
			const route = open()
			await route.onFollowFromSearch(makeArtist('a1', 'Ado'))
			expect(mockGuide.acted).toHaveBeenCalledWith('discovery.follow')
			route.detaching()
		})

		it('ends the bubble field moment on the first follow from a bubble', async () => {
			const route = open()
			await route.onArtistSelected({
				detail: { artist: makeArtist('a1', 'Ado'), position: { x: 0, y: 0 } },
			} as never)
			expect(mockGuide.acted).toHaveBeenCalledWith('discovery.follow')
			route.detaching()
		})

		it(`@spec ${SPEC} "A fan who already follows"`, () => {
			for (let i = 0; i < 20; i++) {
				simulateFollow(mockFollowClient, makeArtist(`a${i}`, `A${i}`))
			}
			const route = open()
			route.onRevealMark(firstName)
			expect(requested()).not.toContain('discovery.follow')
			route.detaching()
		})

		it(`@spec ${SPEC} "First visit after onboarding"`, async () => {
			simulateFollow(mockFollowClient, makeArtist('a1', 'Ado'))
			const route = open()
			route.onRevealMark(firstName)
			expect(requested()).toEqual(['discovery.swap'])

			route.switchView()
			expect(mockGuide.acted).toHaveBeenCalledWith('discovery.swap')
			await swapDone(route)
			route.detaching()

			// The view-swap mark keeps it from coming back on this device.
			mockGuide.request.mockClear()
			const again = open()
			again.onRevealMark(firstName)
			expect(requested()).toEqual([])
			again.detaching()
		})

		it(`@spec ${SPEC} "Fan who signed up with no follows"`, () => {
			const route = open()
			route.onRevealMark(firstName)
			expect(requested()).toEqual(['discovery.follow'])
			route.detaching()

			simulateFollow(mockFollowClient, makeArtist('a1', 'Ado'))
			mockGuide.request.mockClear()
			const later = open()
			later.onRevealMark(firstName)
			expect(requested()).toEqual(['discovery.swap'])
			later.detaching()
		})

		it(`@spec ${SPEC} "Fan in onboarding"`, () => {
			simulateFollow(mockFollowClient, makeArtist('a1', 'Ado'))
			mockOnboarding.isOnboarding = true
			mockOnboarding.isCompleted = false
			const route = open()
			route.onRevealMark(firstName)
			expect(requested()).toEqual([])
			route.detaching()
		})

		it(`@spec ${SPEC} "Fan who switched before"`, () => {
			simulateFollow(mockFollowClient, makeArtist('a1', 'Ado'))
			localStorage.setItem('guide.discoveryViewSwapped', '1')
			const route = open()
			route.onRevealMark(firstName)
			expect(requested()).toEqual([])
			route.detaching()
		})

		it('gives a guest no swap tile moment', () => {
			mockAuth.isAuthenticated = false
			simulateFollow(mockFollowClient, makeArtist('a1', 'Ado'))
			const route = open()
			route.onRevealMark(firstName)
			expect(requested()).toEqual([])
			route.detaching()
		})

		it('ends its moments when the fan leaves Discovery', () => {
			const route = open()
			route.detaching()
			expect(mockGuide.dismiss).toHaveBeenCalledWith(
				'discovery.follow',
				'route_leave',
			)
			expect(mockGuide.dismiss).toHaveBeenCalledWith(
				'discovery.swap',
				'route_leave',
			)
		})

		it(`@spec ${SPEC} "Filter item opens the filter sheet"`, () => {
			const route = buildSut()
			route.loading(undefined, {
				queryParams: new URLSearchParams('view=concerts'),
			} as never)
			route.attached()
			const openFilters = vi.fn()
			route.discoveryConcerts = { openFilters } as never
			const filter = mockFab.actions[0]
			expect(filter.labelKey).toBe('actionMenu.concertsFilter')
			filter.invoke()
			expect(openFilters).toHaveBeenCalledOnce()
			route.detaching()
		})
	})

	describe('bubble field cap — 50 upper limit', () => {
		it('ghost field is initialised to exactly MAX_BUBBLES on cold visit', () => {
			sut.loading()

			// All 50 slots filled with ghost placeholders — field never exceeds cap.
			expect(sut.bubbleStore.field.length).toBe(50)
			expect(sut.bubbleStore.field.every((a) => a.isGhost === true)).toBe(true)
		})

		it('re-entry with a warm field does not exceed MAX_BUBBLES', async () => {
			;(mockArtistClient.listTop as ReturnType<typeof vi.fn>).mockResolvedValue(
				Array.from({ length: 60 }, (_, i) => ({
					id: `artist-${i}`,
					name: `Artist ${i}`,
					mbid: '',
				})),
			)
			await sut.refreshField()

			sut.loading()

			expect(sut.bubbleStore.field.length).toBeLessThanOrEqual(50)
		})
	})
})

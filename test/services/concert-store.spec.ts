import { DI, IEventAggregator, ILogger, Registration } from 'aurelia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { artistHue } from '../../src/adapter/view/artist-colors'
import { HomeChanged } from '../../src/services/events/home-changed'
import { createTestContainer } from '../helpers/create-container'
import { createMockAuth } from '../helpers/mock-auth'

const mockConcertRpcClient = {
	listByArtist: vi.fn().mockResolvedValue([]),
	listFollowed: vi.fn().mockResolvedValue([]),
	listByArtists: vi.fn().mockResolvedValue([]),
}

const mockIConcertRpcClient = DI.createInterface('IConcertRpcClient')
vi.mock('../../src/adapter/rpc/client/concert-client', () => ({
	IConcertRpcClient: mockIConcertRpcClient,
}))

const mockIAuthService = DI.createInterface('IAuthService')
vi.mock('../../src/services/auth-service', () => ({
	IAuthService: mockIAuthService,
}))

const mockIOnboardingService = DI.createInterface('IOnboardingService')
vi.mock('../../src/services/onboarding-service', () => ({
	IOnboardingService: mockIOnboardingService,
	OnboardingStep: {
		LP: 'lp',
		DISCOVERY: 'discovery',
		TIMETABLE: 'timetable',
		DETAIL: 'detail',
		MY_ARTISTS: 'my-artists',
		COMPLETED: 'completed',
	},
}))

const { ConcertStore, IConcertStore } =
	await import('../../src/services/concert-store')

describe('ConcertStore', () => {
	let sut: InstanceType<typeof ConcertStore>
	let mockLoggerWarn: ReturnType<typeof vi.fn>
	let ea: IEventAggregator

	beforeEach(() => {
		vi.clearAllMocks()
		mockConcertRpcClient.listByArtist.mockResolvedValue([])
		mockConcertRpcClient.listFollowed.mockResolvedValue([])
		mockConcertRpcClient.listByArtists.mockResolvedValue([])

		const mockAuth = createMockAuth({ isAuthenticated: true })

		const container = createTestContainer(
			Registration.instance(mockIAuthService, mockAuth),
			Registration.instance(mockIOnboardingService, {
				isOnboarding: false,
			}),
			Registration.instance(mockIConcertRpcClient, mockConcertRpcClient),
		)
		container.register(ConcertStore)
		sut = container.get(IConcertStore)
		ea = container.get(IEventAggregator)
		// The mock ILogger's scopeTo returns the same instance (mockReturnThis),
		// so the scoped logger inside ConcertStore calls the very same
		// warn spy we grab from the container here.
		mockLoggerWarn = (
			container.get(ILogger) as { warn: ReturnType<typeof vi.fn> }
		).warn
	})

	afterEach(() => {
		vi.restoreAllMocks()
	})

	it('reads the follower lists again after the home changed', async () => {
		await sut.listFollowed()
		await sut.listFollowed()
		expect(mockConcertRpcClient.listFollowed).toHaveBeenCalledOnce()

		// Lanes are placed by distance from the home, so a new home drops them.
		ea.publish(new HomeChanged())
		await sut.listFollowed()

		expect(mockConcertRpcClient.listFollowed).toHaveBeenCalledTimes(2)
	})

	describe('listByArtist', () => {
		it('should return concerts from the backend', async () => {
			const fakeConcerts = [{ id: 'c1' }, { id: 'c2' }]
			mockConcertRpcClient.listByArtist.mockResolvedValue(fakeConcerts)

			const result = await sut.listByArtist('artist-1')

			expect(result).toEqual(fakeConcerts)
		})

		it('should forward AbortSignal', async () => {
			const controller = new AbortController()

			await sut.listByArtist('artist-1', controller.signal)

			expect(mockConcertRpcClient.listByArtist).toHaveBeenCalledWith(
				'artist-1',
				controller.signal,
			)
		})

		it('should rethrow errors', async () => {
			mockConcertRpcClient.listByArtist.mockRejectedValue(
				new Error('rpc error'),
			)

			await expect(sut.listByArtist('artist-1')).rejects.toThrow('rpc error')
		})
	})

	describe('listFollowed', () => {
		it('should delegate to rpcClient when not onboarding', async () => {
			const fakeGroups = [{ date: '2026-03-15' }]
			mockConcertRpcClient.listFollowed.mockResolvedValue(fakeGroups)

			const result = await sut.listFollowed()

			expect(result).toEqual(fakeGroups)
			expect(mockConcertRpcClient.listFollowed).toHaveBeenCalled()
		})

		it('should forward AbortSignal', async () => {
			const controller = new AbortController()
			mockConcertRpcClient.listFollowed.mockResolvedValue([])

			await sut.listFollowed(undefined, controller.signal)

			expect(mockConcertRpcClient.listFollowed).toHaveBeenCalledWith(
				undefined,
				controller.signal,
			)
		})

		it('should rethrow errors', async () => {
			mockConcertRpcClient.listFollowed.mockRejectedValue(
				new Error('rpc error'),
			)

			await expect(sut.listFollowed()).rejects.toThrow('rpc error')
		})
	})

	describe('addArtistWithConcerts', () => {
		it('should add artist to the set', () => {
			sut.addArtistWithConcerts('a1')
			expect(sut.artistsWithConcertsCount).toBe(1)

			sut.addArtistWithConcerts('a2')
			expect(sut.artistsWithConcertsCount).toBe(2)
		})

		it('should not duplicate', () => {
			sut.addArtistWithConcerts('a1')
			sut.addArtistWithConcerts('a1')
			expect(sut.artistsWithConcertsCount).toBe(1)
		})
	})

	describe('toDateGroups (highlights by hype level and lane)', () => {
		const dateLD = { year: 2026, month: 3, day: 15 }
		const artist = { id: 'a1', name: 'Band', mbid: '' }

		function concert(id: string) {
			return {
				event: {
					id: { value: id },
					seriesId: { value: 's1' },
					localDate: { value: dateLD },
					venue: { name: { value: 'Venue' } },
				},
				artists: [{ id: { value: 'a1' }, name: { value: 'Band' } }],
				series: { id: { value: 's1' }, title: { value: 'Show' } },
			}
		}

		/** One concert of the artist in each lane, matched as the hype level says. */
		function matchedByLane(hype: 'watch' | 'home' | 'nearby' | 'away') {
			const [dg] = sut.toDateGroups(
				[
					{
						date: { value: dateLD },
						home: [concert('c-home')],
						nearby: [concert('c-nearby')],
						away: [concert('c-away')],
					} as never,
				],
				new Map([['a1', { artist, hype }]]),
				new Map(),
			)
			return {
				shown: [...dg.home, ...dg.nearby, ...dg.away].map((c) => c.id),
				home: dg.home[0].matched,
				nearby: dg.nearby[0].matched,
				away: dg.away[0].matched,
			}
		}

		// @spec components/infrastructure/fan/web/route/timetable "Nearby artist with a distant concert"
		it('highlights a Nearby artist in the home and nearby lanes, not the away lane', () => {
			expect(matchedByLane('nearby')).toMatchObject({
				home: true,
				nearby: true,
				away: false,
			})
		})

		// @spec components/infrastructure/fan/web/route/timetable "Watch artist"
		// @spec components/infrastructure/fan/web/global/timetable-grid "Watch artist always unmatched"
		it('shows a Watch artist concerts in every lane, none highlighted', () => {
			expect(matchedByLane('watch')).toEqual({
				shown: ['c-home', 'c-nearby', 'c-away'],
				home: false,
				nearby: false,
				away: false,
			})
		})

		// @spec components/infrastructure/fan/web/global/timetable-grid "Away artist matched on all stages"
		it('highlights an Away artist in every lane', () => {
			expect(matchedByLane('away')).toMatchObject({
				home: true,
				nearby: true,
				away: true,
			})
		})

		// @spec components/infrastructure/fan/web/global/timetable-grid "Home artist matched only on home stage"
		it('highlights a Home artist in the home lane only', () => {
			expect(matchedByLane('home')).toMatchObject({
				home: true,
				nearby: false,
				away: false,
			})
		})

		// @spec components/infrastructure/fan/web/global/timetable-grid "Match computation is application-code responsibility"
		it('exposes the match as data on each concert, computed from hype level and lane', () => {
			const { home, away } = matchedByLane('home')
			expect(typeof home).toBe('boolean')
			expect(typeof away).toBe('boolean')
		})
	})

	describe('toDateGroupsForLocation (the Concerts view matching and journeys)', () => {
		const SPEC = 'components/infrastructure/fan/web/route/discovery'
		const dateLD = { year: 2026, month: 3, day: 15 }

		function concert(id: string, artistId: string) {
			return {
				event: {
					id: { value: id },
					seriesId: { value: 's1' },
					localDate: { value: dateLD },
					venue: { name: { value: 'Venue' } },
				},
				artists: [{ id: { value: artistId }, name: { value: artistId } }],
				series: { id: { value: 's1' }, title: { value: 'Show' } },
			}
		}

		/** One concert of `artistId` in the HOME lane and one in the NEARBY lane. */
		function lanes(
			artistId: string,
			hypeByArtist: ReadonlyMap<string, 'watch' | 'home' | 'nearby' | 'away'>,
			journeyMap = new Map<string, 'tracking'>(),
		) {
			const [dg] = sut.toDateGroupsForLocation(
				[
					{
						date: { value: dateLD },
						home: [concert('c-home', artistId)],
						nearby: [concert('c-nearby', artistId)],
						away: [],
					} as never,
				],
				hypeByArtist,
				journeyMap,
			)
			return { home: dg.home[0], nearby: dg.nearby[0] }
		}

		it.each([
			['ja', ['韓国', '台湾']],
			['en', ['South Korea', 'Taiwan']],
		])(
			'@spec components/infrastructure/fan/web/global/i18n "A venue outside Japan" (card, %s)',
			(lang, names) => {
				const userStore = (sut as unknown as { userStore: object }).userStore
				Object.defineProperty(userStore, 'currentLanguage', {
					configurable: true,
					get: () => lang,
				})
				const abroad = (id: string, adminArea: string) => {
					const c = concert(id, 'a1')
					Object.assign(c.event.venue, { adminArea: { value: adminArea } })
					return c
				}

				const [dg] = sut.toDateGroupsForLocation(
					[
						{
							date: { value: dateLD },
							home: [abroad('c-kr', 'KR-41'), abroad('c-tw', 'TW-TPE')],
							nearby: [],
							away: [],
						} as never,
					],
					new Map(),
					new Map(),
				)

				expect(dg.home.map((c) => c.locationLabel)).toEqual(names)
			},
		)

		// @spec components/infrastructure/fan/web/global/concert-sheet "Opened from the Concerts view"
		it('keeps the hero the response carries for a performer', () => {
			const c = concert('c-hero', 'a1')
			Object.assign(c.artists[0], {
				fanart: {
					artistHero: {
						images: [
							{ url: { value: 'https://cdn.example/h.webp' }, width: 640 },
						],
					},
				},
			})

			const [dg] = sut.toDateGroupsForLocation(
				[{ date: { value: dateLD }, home: [c], nearby: [], away: [] } as never],
				new Map(),
			)

			expect(dg.home[0].artist?.fanart?.artistHero).toEqual([
				{ url: 'https://cdn.example/h.webp', width: 640 },
			])
		})

		it(`@spec ${SPEC} "Followed artist matched by hype and lane"`, () => {
			const { home, nearby } = lanes('a1', new Map([['a1', 'home']]))
			expect(home.matched).toBe(true)
			expect(nearby.matched).toBe(false)
			expect(home.artistName).toBe('a1')
		})

		it(`@spec ${SPEC} "Artist the fan does not follow is never matched"`, () => {
			const { home, nearby } = lanes('stranger', new Map([['a1', 'away']]))
			expect(home.matched).toBe(false)
			expect(nearby.matched).toBe(false)
		})

		it(`@spec ${SPEC} "Fan with no follows"`, () => {
			// A signed-in fan who follows nobody: an empty follow map. A guest
			// never reaches the Concerts view (discovery-route.spec.ts).
			const { home, nearby } = lanes('a1', new Map())
			expect(home.matched).toBe(false)
			expect(nearby.matched).toBe(false)
		})

		it('resolves a shared bill to the performer the fan follows, not the first listed', () => {
			const bill = {
				...concert('c-home', 'headliner'),
				artists: [
					{ id: { value: 'headliner' }, name: { value: 'Headliner' } },
					{ id: { value: 'support' }, name: { value: 'Support' } },
				],
			}
			const [dg] = sut.toDateGroupsForLocation(
				[
					{
						date: { value: dateLD },
						home: [bill],
						nearby: [],
						away: [],
					} as never,
				],
				new Map([['support', 'home' as const]]),
			)
			expect(dg.home[0].artistName).toBe('Support')
			expect(dg.home[0].matched).toBe(true)
		})

		it('names a bill nobody on which is followed after its first performer', () => {
			const bill = {
				...concert('c-home', 'headliner'),
				artists: [
					{ id: { value: 'headliner' }, name: { value: 'Headliner' } },
					{ id: { value: 'support' }, name: { value: 'Support' } },
				],
			}
			const [dg] = sut.toDateGroupsForLocation(
				[
					{
						date: { value: dateLD },
						home: [bill],
						nearby: [],
						away: [],
					} as never,
				],
				new Map(),
			)
			expect(dg.home[0].artistName).toBe('Headliner')
			expect(dg.home[0].matched).toBe(false)
		})

		it('stamps the journey status from the journey map', () => {
			const { home, nearby } = lanes(
				'a1',
				new Map(),
				new Map([['c-home', 'tracking' as const]]),
			)
			expect(home.journeyStatus).toBe('tracking')
			expect(nearby.journeyStatus).toBeUndefined()
		})
	})

	describe('toDateGroups (badges)', () => {
		const dateLD = { year: 2026, month: 3, day: 15 }
		const artist = { id: 'a1', name: 'Band', mbid: '' }
		const artistMap = new Map([['a1', { artist, hype: 'watch' as const }]])

		function group(organizerId?: string) {
			return {
				date: { value: dateLD },
				home: [
					{
						event: {
							id: { value: 'c1' },
							seriesId: { value: 's1' },
							localDate: { value: dateLD },
							venue: { name: { value: 'Venue' } },
						},
						artists: [{ id: { value: 'a1' }, name: { value: 'Band' } }],
						series: {
							id: { value: 's1' },
							title: { value: 'Show' },
							...(organizerId ? { organizerId: { value: organizerId } } : {}),
						},
					},
				],
				nearby: [],
				away: [],
			}
		}

		it('stamps the journey status on a discovered concert', () => {
			// @spec components/infrastructure/fan/web/route/timetable "Tracked concert"
			const [dg] = sut.toDateGroups(
				[group() as never],
				artistMap,
				new Map([['c1', 'applied' as const]]),
			)
			expect(dg.home[0].isFirstParty).toBe(false)
			expect(dg.home[0].journeyStatus).toBe('applied')
		})

		it('leaves a discovered concert without a journey unbadged', () => {
			// @spec components/infrastructure/fan/web/route/timetable "Concert without a journey"
			const [dg] = sut.toDateGroups([group() as never], artistMap, new Map())
			expect(dg.home[0].journeyStatus).toBeUndefined()
		})

		it('stamps the purchased count and no journey on a first-party concert', () => {
			// @spec components/infrastructure/fan/web/route/timetable "Purchased first-party concert"
			const [dg] = sut.toDateGroups(
				[group('org-1') as never],
				artistMap,
				new Map([['c1', 'applied' as const]]),
				new Map([['c1', 2]]),
			)
			expect(dg.home[0].isFirstParty).toBe(true)
			expect(dg.home[0].purchasedTicketCount).toBe(2)
			expect(dg.home[0].journeyStatus).toBeUndefined()
		})

		it('gives a first-party concert with only a journey no badge', () => {
			// @spec components/infrastructure/fan/web/route/timetable "First-party concert not purchased"
			const [dg] = sut.toDateGroups(
				[group('org-1') as never],
				artistMap,
				new Map([['c1', 'applied' as const]]),
				new Map(),
			)
			expect(dg.home[0].purchasedTicketCount).toBe(0)
			expect(dg.home[0].journeyStatus).toBeUndefined()
		})
	})

	describe('toDateGroups (fanart enrichment)', () => {
		it('attaches the fanart of the followed artist, looked up by artist ID, to each Concert', () => {
			const dateLD = { year: 2026, month: 3, day: 15 }
			const fanart = {
				artistBackground: 'https://assets.fanart.tv/background.jpg',
				artistThumb: 'https://assets.fanart.tv/thumb.jpg',
			}
			// The followed-artist map as the timetable builds it from the
			// FollowService.List response: keyed by artist ID.
			const artistMap = new Map([
				[
					'a-followed',
					{
						artist: { id: 'a-followed', name: 'Support', mbid: '', fanart },
						hype: 'watch' as const,
					},
				],
				[
					'a-plain',
					{
						artist: { id: 'a-plain', name: 'No Art', mbid: '' },
						hype: 'watch' as const,
					},
				],
			])
			const concert = (id: string, performers: string[]) => ({
				event: {
					id: { value: id },
					seriesId: { value: `s-${id}` },
					localDate: { value: dateLD },
					venue: { name: { value: 'Venue' } },
				},
				// The concert payload itself carries no fanart: only IDs and names.
				artists: performers.map((p) => ({
					id: { value: p },
					name: { value: p },
				})),
				series: { id: { value: `s-${id}` }, title: { value: 'Show' } },
			})

			const [dg] = sut.toDateGroups(
				[
					{
						date: { value: dateLD },
						// The followed artist is the second performer on the bill, so
						// the match is by ID, not by position.
						home: [concert('c1', ['a-unfollowed', 'a-followed'])],
						nearby: [concert('c2', ['a-plain'])],
						away: [],
					} as never,
				],
				artistMap,
			)

			expect(dg.home[0].artistId).toBe('a-followed')
			expect(dg.home[0].artist?.fanart).toEqual(fanart)
			// An artist with no fanart leaves the image fields empty (fallback UI).
			expect(dg.nearby[0].artistId).toBe('a-plain')
			expect(dg.nearby[0].artist?.fanart).toBeUndefined()
		})
	})

	describe('toDateGroups (the hero of the response)', () => {
		// The map holds what the fan followed: a guest's copy from the day of
		// the follow, or the welcome preview's bare name.
		// @spec components/infrastructure/fan/web/global/concert-sheet "Artist has a hero"
		it('takes the images from the performer of the response, not from the follow', () => {
			const artistMap = new Map([
				[
					'a1',
					{
						artist: { id: 'a1', name: 'Followed', mbid: '' },
						hype: 'watch' as const,
					},
				],
			])
			const [dg] = sut.toDateGroups(
				[
					{
						date: { value: { year: 2026, month: 3, day: 15 } },
						home: [
							{
								event: {
									id: { value: 'c1' },
									seriesId: { value: 's1' },
									localDate: { value: { year: 2026, month: 3, day: 15 } },
									venue: { name: { value: 'Venue' } },
								},
								artists: [
									{
										id: { value: 'a1' },
										name: { value: 'Followed' },
										fanart: {
											artistHero: {
												images: [
													{
														url: { value: 'https://cdn.example/h.webp' },
														width: 640,
													},
												],
											},
										},
									},
								],
								series: { id: { value: 's1' }, title: { value: 'Show' } },
							},
						],
						nearby: [],
						away: [],
					} as never,
				],
				artistMap,
			)

			expect(dg.home[0].artist?.fanart?.artistHero).toEqual([
				{ url: 'https://cdn.example/h.webp', width: 640 },
			])
		})
	})

	describe('toDateGroups (performer resolution)', () => {
		// A Concert as the RPC client resolves it: its Event, its Series and
		// its performing Artists.
		function makeConcert(
			overrides: Record<string, unknown> = {},
			eventOverrides: Record<string, unknown> = {},
		) {
			return {
				event: {
					id: { value: 'c1' },
					seriesId: { value: 's1' },
					localDate: { value: { year: 2026, month: 3, day: 15 } },
					venue: { name: { value: 'Venue' }, adminArea: { value: 'JP-13' } },
					...eventOverrides,
				},
				artists: [
					{
						id: { value: 'a-headliner' },
						name: { value: 'Headliner' },
						mbid: { value: '' },
					},
				],
				series: {
					id: { value: 's1' },
					title: { value: 'Test Show' },
					sourceUrl: { value: '' },
				},
				...overrides,
			}
		}
		const dateLD = { year: 2026, month: 3, day: 15 }

		it('resolves a followed artist that matches performers[0]', () => {
			const group = {
				date: { value: dateLD },
				home: [makeConcert()],
				nearby: [],
				away: [],
			}
			const artist = { id: 'a-headliner', name: 'Headliner', mbid: '' }
			const artistMap = new Map([
				['a-headliner', { artist, hype: 'watch' as const }],
			])
			const [dg] = sut.toDateGroups([group as never], artistMap)
			expect(dg.home).toHaveLength(1)
			expect(dg.home[0].artistId).toBe('a-headliner')
			expect(dg.home[0].artistName).toBe('Headliner')
			expect(dg.home[0].artist).toBe(artist)
			expect(mockLoggerWarn).not.toHaveBeenCalled()
		})

		// @spec components/infrastructure/fan/web/global/timetable-grid "Artist color source"
		it("carries the resolved artist's hue, computed once from its name", () => {
			const group = {
				date: { value: dateLD },
				home: [makeConcert()],
				nearby: [],
				away: [],
			}
			const artist = { id: 'a-headliner', name: 'Headliner', mbid: '' }
			const artistMap = new Map([
				['a-headliner', { artist, hype: 'watch' as const }],
			])
			const [dg] = sut.toDateGroups([group as never], artistMap)
			// The card hands this to CSS as-is, so it has to be the same hue the
			// name always maps to — the colour identity a fan learns.
			expect(dg.home[0].artistHue).toBe(artistHue('Headliner'))
		})

		it('picks the first MATCHED performer, not necessarily performers[0]', () => {
			// performers[0] is an unfollowed headliner; performers[1] is the
			// followed support act. The resolver must skip the headliner and
			// resolve the support act so the entity's artist context is
			// internally consistent.
			const concert = makeConcert({
				artists: [
					{
						id: { value: 'a-unfollowed-headliner' },
						name: { value: 'Headliner' },
						mbid: { value: '' },
					},
					{
						id: { value: 'a-followed-support' },
						name: { value: 'Support' },
						mbid: { value: '' },
					},
				],
			})
			const group = {
				date: { value: dateLD },
				home: [concert],
				nearby: [],
				away: [],
			}
			const artist = { id: 'a-followed-support', name: 'Support', mbid: '' }
			const artistMap = new Map([
				['a-followed-support', { artist, hype: 'watch' as const }],
			])
			const [dg] = sut.toDateGroups([group as never], artistMap)
			expect(dg.home[0].artistId).toBe('a-followed-support')
			expect(dg.home[0].artist).toBe(artist)
		})

		it('logs a warn when no performer resolves against artistMap', () => {
			const group = {
				date: { value: dateLD },
				home: [makeConcert()],
				nearby: [],
				away: [],
			}
			// artistMap intentionally has a different artist than the
			// concert's performer — the inner loop finds no match.
			const artistMap = new Map([
				[
					'a-someone-else',
					{
						artist: { id: 'a-someone-else', name: 'X', mbid: '' },
						hype: 'watch' as const,
					},
				],
			])
			sut.toDateGroups([group as never], artistMap)
			// One batched warn per group covering all unresolved concerts
			// (not one per concert) — a systematic mismatch would otherwise
			// produce O(N) entries per page load. Each entry is tagged with
			// the lane it failed in so on-call can tell follower-lane
			// mismatches apart from proximity-lane noise.
			expect(mockLoggerWarn).toHaveBeenCalledWith(
				expect.stringContaining('no performer resolved'),
				expect.objectContaining({
					count: 1,
					concertIds: ['c1'],
					lanes: ['home'],
				}),
			)
		})

		it('excludes a concert whose localDate is missing', () => {
			const group = {
				date: { value: dateLD },
				home: [makeConcert({}, { localDate: undefined })],
				nearby: [],
				away: [],
			}
			const artist = { id: 'a-headliner', name: 'Headliner', mbid: '' }
			const artistMap = new Map([
				['a-headliner', { artist, hype: 'watch' as const }],
			])
			const [dg] = sut.toDateGroups([group as never], artistMap)
			expect(dg.home).toHaveLength(0)
		})
	})
})

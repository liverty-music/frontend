import { I18N } from '@aurelia/i18n'
import { IRouter } from '@aurelia/router'
import { DI, IEventAggregator, ILogger, INode, Registration } from 'aurelia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { createMockAnalytics } from '../../../test/helpers/mock-analytics'
import { ITicketJourneyRpcClient } from '../../adapter/rpc/client/ticket-journey-client'
import type { Concert } from '../../entities/concert'
import { IAnalyticsService } from '../../lib/analytics/analytics-service'
import { IShareDevice } from '../../lib/share/share-device'
import { IAudioEngine } from '../../services/audio-engine'
import { IAuthService } from '../../services/auth-service'
import { IConcertStore } from '../../services/concert-store'
import { IFollowStore } from '../../services/follow-store'
import { IHapticService } from '../../services/haptic-service'
import { ITicketJourneyStore } from '../../services/ticket-journey-store'
import { IUserStore } from '../../services/user-store'
import type { PickFace } from './pick-face'
import { TimetablePickRoute } from './timetable-pick-route'

const renders: ((blob: Blob) => void)[] = []
const failures: ((err: Error) => void)[] = []
vi.mock('../timetable/share/lineup-image', () => ({
	renderPoster: () =>
		new Promise<Blob>((resolve, reject) => {
			renders.push(resolve)
			failures.push(reject)
		}),
}))

const face = { concertId: 'c1' } as PickFace

const analytics = createMockAnalytics()

function setup(
	journeys: Partial<
		Record<'setStatus' | 'delete' | 'journeyMap', unknown>
	> = {},
	router: object = {},
	navigator: object = {},
) {
	const container = DI.createContainer()
	const fakes: [unknown, object][] = [
		[INode, document.createElement('div')],
		[I18N, { tr: (key: string) => key, getLocale: () => 'ja' }],
		[IRouter, router],
		[IConcertStore, {}],
		[IFollowStore, {}],
		[ITicketJourneyStore, { journeyMap: new Map(), ...journeys }],
		[IAudioEngine, { playPaper: () => {} }],
		[IHapticService, { pulse: () => {} }],
		[IShareDevice, { navigator, download: vi.fn() }],
		[IUserStore, { currentDisplayName: null }],
		[IAnalyticsService, analytics],
		[IEventAggregator, { publish: () => {}, subscribe: () => {} }],
	]
	for (const [key, value] of fakes) {
		container.register(Registration.instance(key as never, value))
	}
	return container.invoke(TimetablePickRoute)
}

describe('TimetablePickRoute', () => {
	beforeEach(() => {
		renders.length = 0
		failures.length = 0
		vi.clearAllMocks()
		vi.useFakeTimers({ toFake: ['Date'], now: new Date(2027, 0, 10) })
		vi.stubGlobal(
			'URL',
			Object.assign(class extends URL {}, {
				createObjectURL: vi.fn(() => 'blob:1'),
				revokeObjectURL: vi.fn(),
			}),
		)
	})

	afterEach(() => {
		vi.useRealTimers()
		vi.unstubAllGlobals()
	})

	/** The picking screen of a fan whose live lineup holds `count` concerts. */
	function withLineup(count: number, navigator: object = {}) {
		const ids = Array.from({ length: count }, (_, i) => `c${i + 1}`)
		const route = setup(
			{ journeyMap: new Map(ids.map((id) => [id, 'tracking'])) },
			{},
			navigator,
		)
		route['hypes'] = new Map([['a1', 'away']])
		route['dates'] = ids.map((id, i) => ({
			dateKey: `2027-02-0${i + 1}`,
			isFirstOfMonth: i === 0,
			home: [
				{
					id,
					date: new Date(2027, 1, i + 1),
					timeZone: 'Asia/Tokyo',
					performers: [{ id: 'a1', name: 'Artist' }],
					venueName: 'Zepp',
				} as unknown as Concert,
			],
			nearby: [],
			away: [],
		}))
		return route
	}
	const sent = (name: string) =>
		analytics.capture.mock.calls.filter(([event]) => event === name)

	// @spec components/infrastructure/fan/web/route/timetable "Third stub shows the poster"
	it('reports the shown poster as a preview with its concerts', async () => {
		const route = withLineup(3)

		route.showPoster()
		await vi.waitFor(() => expect(renders).toHaveLength(1))
		expect(sent('share.preview.opened')).toEqual([])
		renders[0](new Blob())
		await vi.waitFor(() => expect(route.posterUrl).not.toBe(''))

		expect(sent('share.preview.opened')).toEqual([
			[
				'share.preview.opened',
				{ kind: 'timetable', screen: 'timetable_pick', item_count: 3 },
			],
		])
	})

	// @spec components/infrastructure/fan/web/route/timetable "Poster cannot be drawn"
	it('reports no preview when the poster cannot be drawn', async () => {
		const route = withLineup(3)

		route.showPoster()
		await vi.waitFor(() => expect(failures).toHaveLength(1))
		failures[0](new Error('no canvas'))
		await vi.waitFor(() => expect(route.posterFailed).toBe(true))

		expect(sent('share.preview.opened')).toEqual([])

		// Opened again, the poster is being drawn and has not failed yet.
		route.showDeck()
		route.showPoster()
		expect(route.posterFailed).toBe(false)
	})

	// @spec components/infrastructure/fan/web/route/timetable "Share from the picking screen"
	it.each([
		['completed', async () => {}],
		[
			'failed',
			async () => {
				throw new Error('refused')
			},
		],
	])(
		'reports a components/infrastructure/fan/web/ share of the poster with the screen',
		async (outcome, share) => {
			const route = withLineup(3, { canShare: () => true, share })
			route.showPoster()
			await vi.waitFor(() => expect(renders).toHaveLength(1))
			renders[0](new Blob())
			await vi.waitFor(() => expect(route.posterUrl).not.toBe(''))

			await route.share()

			expect(sent('timetable.shared')).toEqual([
				[
					'timetable.shared',
					{
						outcome,
						screen: 'timetable_pick',
						concert_count: 3,
						images: 'poster',
						has_display_name: false,
					},
				],
			])
		},
	)

	it('does not report the failure of an earlier drawing', async () => {
		const route = setup()

		route.showPoster()
		await vi.waitFor(() => expect(failures).toHaveLength(1))
		route.showDeck()
		route.showPoster()
		await vi.waitFor(() => expect(failures).toHaveLength(2))
		failures[0](new Error('late'))
		await new Promise((resolve) => setTimeout(resolve, 0))

		expect(route.posterFailed).toBe(false)
	})

	it('adds no stub for a ticket that lands after the screen is left', async () => {
		const route = setup({ setStatus: async () => {} })
		let land = () => {}
		const done = new Promise<void>((resolve) => {
			land = resolve
		})

		route.onTorn({ key: 1, face })
		route.onLeaving(
			{ key: 1, face },
			new CustomEvent('ticket-leaving', { detail: { done } }),
		)
		route.detaching()
		land()
		await route['exit']

		expect(route.view).toBe('deck')
		expect(route.stubs).toEqual([])
	})

	it.each([
		['the timetable', 'https://app.test/timetable?x=1', 1, 0],
		['another page', 'https://app.test/welcome', 0, 1],
	])(
		'goes back in history only when %s came before',
		async (_, url, backs, loads) => {
			const back = vi.fn()
			const load = vi.fn()
			vi.stubGlobal('history', { back })
			vi.stubGlobal('navigation', {
				canGoBack: true,
				currentEntry: { index: 1 },
				entries: () => [{ url }, { url: 'https://app.test/timetable/pick' }],
			})
			const route = setup({}, { load })

			route.back()

			expect(back).toHaveBeenCalledTimes(backs)
			expect(load).toHaveBeenCalledTimes(loads)
		},
	)

	it('keeps only the latest poster when an earlier one is drawn late', async () => {
		const route = setup()

		route.showPoster()
		await vi.waitFor(() => expect(renders).toHaveLength(1))
		route.showDeck()
		route.showPoster()
		await vi.waitFor(() => expect(renders).toHaveLength(2))
		renders[1](new Blob())
		renders[0](new Blob())
		await vi.waitFor(() => expect(route.posterUrl).not.toBe(''))
		await new Promise((resolve) => setTimeout(resolve, 0))

		expect(URL.createObjectURL).toHaveBeenCalledTimes(1)
	})

	it('removes nothing when the stub is taken back before its save fails', async () => {
		const remove = vi.fn(async () => {
			throw new Error('not found')
		})
		const route = setup({
			setStatus: async () => {
				throw new Error('unavailable')
			},
			delete: remove,
		})

		route.onTorn({ key: 1, face })
		route.stubs = [{ face, locked: false }]
		route.busy = false
		route.putBack(route.stubs[0])
		await route['writes']

		expect(remove).not.toHaveBeenCalled()
		expect(route.stubs).toEqual([])
		expect(route.queue.map((t) => t.face.concertId)).toEqual(['c1'])
	})

	// @spec stories/track-ticket-journey "A torn ticket is tracked everywhere"
	// @spec stories/track-ticket-journey "The stub is taken back"
	it('writes a torn ticket to the store the Timetable and the concert sheet read, and takes it out again', async () => {
		// The real store: it is the one owner of journeys the other screens read.
		const rpc = {
			list: vi.fn(async () => new Map()),
			setStatus: vi.fn(async () => {}),
			delete: vi.fn(async () => {}),
			inferTracking: vi.fn(async () => true),
		}
		const container = DI.createContainer()
		const fakes: [unknown, object][] = [
			[INode, document.createElement('div')],
			[I18N, { tr: (key: string) => key, getLocale: () => 'ja' }],
			[IRouter, {}],
			[IConcertStore, {}],
			[IFollowStore, {}],
			[ITicketJourneyRpcClient, rpc],
			[IAuthService, { isAuthenticated: true }],
			[ILogger, { scopeTo: () => ({ info() {}, warn() {}, error() {} }) }],
			[IAudioEngine, { playPaper: () => {} }],
			[IHapticService, { pulse: () => {} }],
			[IShareDevice, {}],
			[IUserStore, { currentDisplayName: null }],
			[IAnalyticsService, analytics],
			[
				IEventAggregator,
				{ publish: () => {}, subscribe: () => ({ dispose() {} }) },
			],
		]
		for (const [key, value] of fakes) {
			container.register(Registration.instance(key as never, value))
		}
		const store = container.get(ITicketJourneyStore)
		const route = container.invoke(TimetablePickRoute)

		route.onTorn({ key: 1, face })
		await route['writes']

		expect(store.statusFor('c1')).toBe('tracking')

		route.stubs = [{ face, locked: false }]
		route.busy = false
		route.putBack(route.stubs[0])
		await route['writes']

		expect(store.statusFor('c1')).toBeUndefined()
	})
})

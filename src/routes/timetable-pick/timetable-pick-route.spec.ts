import { I18N } from '@aurelia/i18n'
import { IRouter } from '@aurelia/router'
import { DI, IEventAggregator, ILogger, INode, Registration } from 'aurelia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ITicketJourneyRpcClient } from '../../adapter/rpc/client/ticket-journey-client'
import { IAnalyticsService } from '../../lib/analytics/analytics-service'
import { IShareDevice } from '../../lib/share/share-device'
import { IAudioEngine } from '../../services/audio-engine'
import { IAuthService } from '../../services/auth-service'
import { IConcertStore } from '../../services/concert-store'
import { IFollowStore } from '../../services/follow-store'
import { IHapticService } from '../../services/haptic-service'
import { ITicketJourneyStore } from '../../services/ticket-journey-store'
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

function setup(
	journeys: Partial<Record<'setStatus' | 'delete', unknown>> = {},
	router: object = {},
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
		[IShareDevice, {}],
		[IAnalyticsService, {}],
		[IEventAggregator, { publish: () => {} }],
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
		vi.stubGlobal(
			'URL',
			Object.assign(class extends URL {}, {
				createObjectURL: vi.fn(() => 'blob:1'),
				revokeObjectURL: vi.fn(),
			}),
		)
	})

	afterEach(() => vi.unstubAllGlobals())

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
		// biome-ignore lint/complexity/useLiteralKeys: `exit` is private, and only bracket access passes the type check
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
		// biome-ignore lint/complexity/useLiteralKeys: `writes` is private, and only bracket access passes the type check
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
			[IAnalyticsService, {}],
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
		// biome-ignore lint/complexity/useLiteralKeys: `writes` is private, and only bracket access passes the type check
		await route['writes']

		expect(store.statusFor('c1')).toBe('tracking')

		route.stubs = [{ face, locked: false }]
		route.busy = false
		route.putBack(route.stubs[0])
		// biome-ignore lint/complexity/useLiteralKeys: `writes` is private, and only bracket access passes the type check
		await route['writes']

		expect(store.statusFor('c1')).toBeUndefined()
	})
})

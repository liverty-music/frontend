import { I18N } from '@aurelia/i18n'
import { IRouter } from '@aurelia/router'
import { DI, IEventAggregator, INode, Registration } from 'aurelia'
import { describe, expect, it, vi } from 'vitest'
import { IAnalyticsService } from '../../lib/analytics/analytics-service'
import { IShareDevice } from '../../lib/share/share-device'
import { IAudioEngine } from '../../services/audio-engine'
import { IConcertStore } from '../../services/concert-store'
import { IFollowStore } from '../../services/follow-store'
import { IHapticService } from '../../services/haptic-service'
import { ITicketJourneyStore } from '../../services/ticket-journey-store'
import type { PickFace } from './pick-face'
import { TimetablePickRoute } from './timetable-pick-route'

const renders: ((blob: Blob) => void)[] = []
vi.mock('../timetable/share/lineup-image', () => ({
	renderPoster: () => new Promise<Blob>((resolve) => renders.push(resolve)),
}))

const face = { concertId: 'c1' } as PickFace

function setup(
	journeys: Partial<Record<'setStatus' | 'delete', unknown>> = {},
) {
	const container = DI.createContainer()
	const fakes: [unknown, object][] = [
		[INode, document.createElement('div')],
		[I18N, { tr: (key: string) => key, getLocale: () => 'ja' }],
		[IRouter, {}],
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
	it('keeps only the latest poster when an earlier one is drawn late', async () => {
		const created = vi.fn(() => `blob:${created.mock.calls.length}`)
		vi.stubGlobal('URL', { createObjectURL: created, revokeObjectURL: vi.fn() })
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

		expect(created).toHaveBeenCalledTimes(1)
		vi.unstubAllGlobals()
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
})

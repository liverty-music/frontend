import { IRouter } from '@aurelia/router'
import { tasksSettled } from '@aurelia/runtime'
import { createFixture } from '@aurelia/testing'
import { SeatTypeSchema } from '@buf/liverty-music_schema.bufbuild_es/liverty_music/entity/v1/seat_type_pb.js'
import {
	PublishState,
	Visibility,
} from '@buf/liverty-music_schema.bufbuild_es/liverty_music/entity/v1/series_pb.js'
import { create } from '@bufbuild/protobuf'
import { Code, ConnectError } from '@connectrpc/connect'
import { Registration } from 'aurelia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ConcertRoute } from '../../../organizer/concert/concert-route'
import { ConsoleI18nConfiguration } from '../../../organizer/i18n/console-language'
import ja from '../../../organizer/locales/ja/translation.json'
import { ISeatTypeClient } from '../../../organizer/services/seat-type-client'
import { ISeriesClient } from '../../../organizer/services/series-client'
import { ITicketSaleClient } from '../../../organizer/services/ticket-sale-client'
import { ITicketStockClient } from '../../../organizer/services/ticket-stock-client'
import { IBreadcrumbs } from '../../../organizer/shell/breadcrumbs'
import { IConsoleContext } from '../../../organizer/shell/console-context'
import { ConsoleSnackbar } from '../../../organizer/ui/console-snackbar/console-snackbar'
import { ISnackbar } from '../../../organizer/ui/console-snackbar/snackbar'
import { authoredSeries } from '../authored-series'
import { timeOfDayAt, venueIn } from '../zoned-fixtures'

/** 2026-12-11 18:00 in Japan time. */
const DRAFT_START = new Date(Date.UTC(2026, 11, 11, 9, 0))

const draftConcert = authoredSeries({
	series: {
		id: { value: 's-1' },
		title: { value: 'XX Tour 2026' },
		visibility: Visibility.PUBLIC,
	},
	events: [
		{
			id: { value: 'e-1' },
			publishState: PublishState.DRAFT,
			localDate: { value: { year: 2026, month: 12, day: 11 } },
			startTime: { value: timeOfDayAt(DRAFT_START) },
			venue: venueIn('Zepp Haneda'),
		},
	],
	performers: [{ id: { value: 'a-1' } }],
})

const publishedConcert = authoredSeries({
	series: {
		id: { value: 's-1' },
		title: { value: 'XX Tour 2026' },
		visibility: Visibility.PUBLIC,
	},
	events: [
		{
			id: { value: 'e-1' },
			publishState: PublishState.PUBLISHED,
			localDate: { value: { year: 2026, month: 12, day: 11 } },
			startTime: { value: timeOfDayAt(DRAFT_START) },
			venue: venueIn('Zepp Haneda'),
		},
	],
	performers: [{ id: { value: 'a-1' } }],
})

/**
 * The concert page built from the fixture's container with its clients
 * stubbed; the console's real snackbar host is rendered so a message is read
 * as the member sees it.
 */
async function mount(
	publish: ReturnType<typeof vi.fn>,
	seatTypes: {
		list?: ReturnType<typeof vi.fn>
		delete?: ReturnType<typeof vi.fn>
	} = {},
) {
	const list = vi.fn().mockResolvedValue([draftConcert])
	const fixture = createFixture(
		'<console-snackbar></console-snackbar>',
		class {},
		[
			ConsoleI18nConfiguration,
			ConsoleSnackbar,
			Registration.instance(ISeriesClient, { list, publish }),
			Registration.instance(ITicketSaleClient, {
				listByEvent: vi.fn().mockResolvedValue([]),
			}),
			Registration.instance(ISeatTypeClient, {
				listBySeries: seatTypes.list ?? vi.fn().mockResolvedValue([]),
				delete: seatTypes.delete ?? vi.fn(),
			}),
			Registration.instance(ITicketStockClient, {
				listByEvent: vi.fn().mockResolvedValue({ ticketStocks: [] }),
			}),
			Registration.instance(IBreadcrumbs, { set: vi.fn() }),
			Registration.instance(IRouter, { load: vi.fn() }),
			Registration.instance(IConsoleContext, {
				scope: { organizer: 'org-1', artist: 'a-1' },
				artistId: 'a-1',
			}),
		],
	)
	await fixture.startPromise
	await tasksSettled()
	const vm: ConcertRoute = fixture.container.invoke(ConcertRoute)
	vm.loading({ artistId: 'a-1', seriesId: 's-1' })
	await vm.load()
	vm.publishDialog = { ask: vi.fn().mockResolvedValue(true) } as never
	const snackbar = fixture.container.get(ISnackbar)
	const host = fixture.appHost.querySelector('console-snackbar')
	if (!host?.shadowRoot) throw new Error('console-snackbar did not render')
	const root = host.shadowRoot
	vm.deleteSeatTypeDialog = { ask: vi.fn().mockResolvedValue(true) } as never
	const done = async () => {
		await tasksSettled()
		vm.detaching()
		await fixture.tearDown()
	}
	return { vm, list, snackbar, root, done }
}

describe('concert page publish', () => {
	beforeEach(() => {
		localStorage.clear()
		vi.spyOn(navigator, 'languages', 'get').mockReturnValue(['ja-JP', 'ja'])
		vi.spyOn(navigator, 'language', 'get').mockReturnValue('ja-JP')
		// jsdom has no Popover API; the snack-bar opens each message as a popover.
		HTMLElement.prototype.showPopover ??= () => {}
		HTMLElement.prototype.hidePopover ??= () => {}
	})
	afterEach(() => {
		vi.restoreAllMocks()
	})

	it('@spec components/infrastructure/organizer/web/route/concert "Publish refused"', async () => {
		const publish = vi
			.fn()
			.mockRejectedValue(new ConnectError('refused', Code.FailedPrecondition))
		const { vm, list, snackbar, root, done } = await mount(publish)
		const showError = vi.spyOn(snackbar, 'showError')
		// Another member published the date a moment before.
		list.mockResolvedValue([publishedConcert])

		await vm.publish()
		await tasksSettled()

		expect(publish).toHaveBeenCalledWith('s-1', ['e-1'])
		expect(showError).toHaveBeenCalledTimes(1)
		expect(showError).toHaveBeenCalledWith('concert.publishRefused')
		expect(root.querySelector('.snack-message')?.textContent?.trim()).toBe(
			ja.concert.publishRefused,
		)
		expect(ja.concert.publishRefused).toBe(
			'選んだ公演日のうち、このままでは公開できないものがあります。公演の編集で、足りない項目を確認してください。',
		)
		expect(root.querySelector('.snack-action-btn')).toBeNull()
		// The page reads the concert again and shows the date published.
		expect(list).toHaveBeenCalledTimes(2)
		expect(vm.rows[0]?.cells.state).toMatchObject({
			labelKey: 'publishState.published',
		})
		expect(vm.publishing).toBe(false)
		await done()
	})

	it('keeps the generic message for a publish that failed to run', async () => {
		const publish = vi
			.fn()
			.mockRejectedValue(new ConnectError('down', Code.Unavailable))
		const { vm, list, snackbar, done } = await mount(publish)
		const showError = vi.spyOn(snackbar, 'showError')

		await vm.publish()

		expect(showError).toHaveBeenCalledWith('event.publishFailed')
		expect(list).toHaveBeenCalledTimes(1)
		await done()
	})
})

describe('concert page seat types', () => {
	beforeEach(() => {
		localStorage.clear()
		vi.spyOn(navigator, 'languages', 'get').mockReturnValue(['ja-JP', 'ja'])
		vi.spyOn(navigator, 'language', 'get').mockReturnValue('ja-JP')
		HTMLElement.prototype.showPopover ??= () => {}
		HTMLElement.prototype.hidePopover ??= () => {}
	})
	afterEach(() => {
		vi.restoreAllMocks()
	})

	it('refuses to delete a seat type the server finds stocked, with its reason', async () => {
		// The page read no stock, but a date stocked S席 since (another member).
		const sSeat = create(SeatTypeSchema, {
			id: { value: 'seat-1' },
			seriesId: { value: 's-1' },
			name: { value: 'S席' },
			price: { value: 8000n },
		})
		const list = vi.fn().mockResolvedValue([sSeat])
		const del = vi
			.fn()
			.mockRejectedValue(
				new ConnectError('seat type in use', Code.FailedPrecondition),
			)
		const { vm, root, done } = await mount(vi.fn(), { list, delete: del })
		await vi.waitFor(() => expect(vm.seatTypes).toHaveLength(1))
		expect(vm.seatTypes.map((t) => t.name)).toEqual(['S席'])

		await vm.deleteSeatType(vm.seatTypes[0])
		await tasksSettled()

		expect(vm.deleteSeatTypeDialog.ask).toHaveBeenCalledTimes(1)
		expect(del).toHaveBeenCalledTimes(1)
		expect(del.mock.calls[0][0]).toBe('seat-1')
		expect(root.querySelector('.snack-message')?.textContent?.trim()).toBe(
			'S席は公演日に枚数があるため削除できません。',
		)
		// The page reads the seat types again and still lists S席.
		expect(list).toHaveBeenCalledTimes(2)
		expect(vm.seatTypes.map((t) => t.name)).toEqual(['S席'])
		await done()
	})
})

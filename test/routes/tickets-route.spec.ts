import { I18nConfiguration } from '@aurelia/i18n'
import { tasksSettled } from '@aurelia/runtime'
import { createFixture } from '@aurelia/testing'
import { ArtistSchema } from '@buf/liverty-music_schema.bufbuild_es/liverty_music/entity/v1/artist_pb.js'
import { ConcertSchema } from '@buf/liverty-music_schema.bufbuild_es/liverty_music/entity/v1/concert_pb.js'
import {
	PublishState,
	SeriesSchema,
} from '@buf/liverty-music_schema.bufbuild_es/liverty_music/entity/v1/series_pb.js'
import { TicketStatus } from '@buf/liverty-music_schema.bufbuild_es/liverty_music/entity/v1/ticket_pb.js'
import { create } from '@bufbuild/protobuf'
import { timestampFromDate } from '@bufbuild/protobuf/wkt'
import { Code, ConnectError } from '@connectrpc/connect'
import {
	CustomElement,
	type IContainer,
	IEventAggregator,
	Registration,
} from 'aurelia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
	decodeAdmissionCode,
	SIGN_ALGORITHM,
} from '../../shared/lib/admission-code/admission-code'
import { concertResolver } from '../../shared/lib/concert/resolve-concert'
import { Snack } from '../../shared/ui/snack-bar/snack'
import { IScreenWakeLock } from '../../src/adapter/browser/screen-wake-lock'
import {
	IConcertRpcClient,
	IOrderRpcClient,
	IResaleListingRpcClient,
	ITicketRpcClient,
	ITicketSaleRpcClient,
	IWalletPublicKeyRpcClient,
} from '../../src/adapter/rpc/clients'
import {
	clearTicketPresets,
	loadTicketPreset,
} from '../../src/adapter/storage/ticket-preset-storage'
import { IWalletStorage } from '../../src/adapter/storage/wallet-storage'
import { StorageKeys } from '../../src/constants/storage-keys'
import type { ResaleListing } from '../../src/entities/resale-listing'
import type { Ticket } from '../../src/entities/ticket'
import {
	type EventTicketSales,
	NO_TICKET_SALES,
	type TicketStock,
} from '../../src/entities/ticket-sale'
import { IAnalyticsService } from '../../src/lib/analytics/analytics-service'
import ja from '../../src/locales/ja/translation.json'
import {
	ADMISSION_POLL_MS,
	TicketsRoute,
} from '../../src/routes/tickets/tickets-route'
import { AdmissionStamp } from '../../src/routes/tickets/virtual-ticket/admission-stamp'
import { IShareImage } from '../../src/routes/tickets/virtual-ticket/share-image'
import { VirtualTicket } from '../../src/routes/tickets/virtual-ticket/virtual-ticket'
import { IAuthService } from '../../src/services/auth-service'
import { SignedOut } from '../../src/services/events/signed-out'
import { ITicketWallet, TicketWallet } from '../../src/services/ticket-wallet'
import { IUserStore } from '../../src/services/user-store'
import { createTestContainer } from '../helpers/create-container'
import { ticketOf } from '../helpers/entities'
import { FakeWalletStorage } from '../helpers/fake-wallet-storage'
import { createMockAuth } from '../helpers/mock-auth'
import { tokyoTimeOfDay } from '../helpers/tokyo-time'
import { useViewerZone } from '../helpers/viewer-zone'

// The virtual ticket's renderer fails at once, as it does without WebGL, so
// the ticket settles and a pressed stamp appears without loading PixiJS.
vi.mock('../../src/routes/tickets/virtual-ticket/ticket-renderer', () => ({
	TicketRenderer: {
		create: vi.fn(async () => {
			throw new Error('no WebGL')
		}),
	},
	sheetSupported: () => false,
}))

const USER = '019a0000-0000-7000-8000-000000000001'
const EVENT = '019a0000-0000-7000-8000-0000000000e1'
const LATER_EVENT = '019a0000-0000-7000-8000-0000000000e2'
const PAST_EVENT = '019a0000-0000-7000-8000-0000000000e3'
const COVER_URL = 'https://cdn.liverty-music.app/cdn/org-1/cover-1/large.webp'
const ticketId = (i: number) =>
	`019a0000-0000-7000-8000-${String(i).padStart(12, '0')}`

/** An instant at the given Japan-time hour on a 2026-11 day. */
function jst(day: number, hour: number, minute = 0, second = 0): Date {
	return new Date(Date.UTC(2026, 10, day, hour - 9, minute, second))
}

interface TicketOpts {
	event?: string
	status?: TicketStatus
	admitted?: Date
}

function fanTicket(i: number, o: TicketOpts = {}): Ticket {
	return ticketOf({
		id: { value: ticketId(i) },
		eventId: { value: o.event ?? EVENT },
		orderId: { value: 'order-1' },
		userId: { value: USER },
		resaleWithoutConsentProhibited: true,
		status: o.status ?? TicketStatus.ISSUED,
		issueTime: timestampFromDate(jst(1, 10)),
		admitTime: o.admitted ? timestampFromDate(o.admitted) : undefined,
	})
}

/** A ConcertService.Get result, resolved the way the RPC client resolves it. */
function protoConcert(
	id: string,
	day: number,
	abroad?: { zone: string; date: { year: number; month: number; day: number } },
) {
	const concert = create(ConcertSchema, {
		event: {
			id: { value: id },
			localDate: { value: abroad?.date ?? { year: 2026, month: 11, day } },
			openTime: { value: tokyoTimeOfDay(jst(day, 17, 30)) },
			startTime: {
				value: abroad
					? { hours: 16, minutes: 0 }
					: tokyoTimeOfDay(jst(day, 18, 30)),
			},
			listedVenueName: { value: 'Shibuya WWW' },
			venue: {
				adminArea: { value: 'JP-13' },
				timeZone: { value: abroad?.zone ?? 'Asia/Tokyo' },
			},
			seriesId: { value: 'series-1' },
		},
		artistIds: [{ value: 'artist-1' }],
	})
	const artist = create(ArtistSchema, {
		id: { value: 'artist-1' },
		name: { value: '米津玄師' },
	})
	const series = create(SeriesSchema, {
		id: { value: 'series-1' },
		title: { value: `LIVE ${day}` },
		coverImage: { large: { value: COVER_URL } },
		organizerId: { value: 'org-1' },
		publishState: PublishState.PUBLISHED,
	})
	return concertResolver([series], [artist])(concert)
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
	return a.length === b.length && a.every((v, i) => v === b[i])
}

/** The raw public key of a key pair made on some other device. */
async function otherDeviceKey(): Promise<Uint8Array> {
	const pair = await crypto.subtle.generateKey(
		{ name: 'ECDSA', namedCurve: 'P-256' },
		false,
		['sign', 'verify'],
	)
	return new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey))
}

async function verifies(
	publicKey: Uint8Array,
	signature: Uint8Array,
	signed: Uint8Array,
): Promise<boolean> {
	const key = await crypto.subtle.importKey(
		'raw',
		new Uint8Array(publicKey),
		{ name: 'ECDSA', namedCurve: 'P-256' },
		false,
		['verify'],
	)
	return crypto.subtle.verify(
		SIGN_ALGORITHM,
		key,
		new Uint8Array(signature),
		new Uint8Array(signed),
	)
}

/**
 * A pass-through bottom sheet (jsdom has no Popover API); its own behaviour is
 * covered by the bottom-sheet specs.
 */
const BottomSheetStub = CustomElement.define(
	{
		name: 'bottom-sheet',
		template: '<au-slot></au-slot>',
		bindables: ['open', 'dismissable', 'ariaLabel'],
	},
	class {},
)

const offlineError = () => new ConnectError('Failed to fetch', Code.Unavailable)

useViewerZone('Asia/Tokyo')

describe('TicketsRoute', () => {
	let storage: FakeWalletStorage
	let ticketClient: { list: ReturnType<typeof vi.fn> }
	/** The fan's WalletPublicKey on the server (null: no entry device). */
	let serverKey: Uint8Array | null
	let keyClient: {
		get: ReturnType<typeof vi.fn>
		register: ReturnType<typeof vi.fn>
	}
	let concertClient: { get: ReturnType<typeof vi.fn> }
	/** The signed-in fan's User as the app holds it. */
	let userStore: {
		currentLanguage: string
		current?: { id: string; fullName?: string; phoneNumber?: string }
	}
	let wakeLock: {
		acquire: ReturnType<typeof vi.fn>
		release: ReturnType<typeof vi.fn>
	}
	let resaleClient: {
		list: ReturnType<typeof vi.fn>
		create: ReturnType<typeof vi.fn>
		withdraw: ReturnType<typeof vi.fn>
	}
	let saleClient: { listByEvent: ReturnType<typeof vi.fn> }
	/** OrderService: every ticket's Order is of the S席 stock. */
	let orderClient: { get: ReturnType<typeof vi.fn> }
	let shareImage: { share: ReturnType<typeof vi.fn> }
	let analytics: { capture: ReturnType<typeof vi.fn> }

	/** event-1's sales with its S席 stock, 5000 yen. */
	function salesWith(o: Partial<TicketStock> = {}): EventTicketSales {
		return {
			sales: [],
			stocks: [
				{
					id: 'stock-s',
					eventId: EVENT,
					seatTypeId: 'seat-s',
					seatTypeName: 'S席',
					price: 5000,
					state: 'soldOut',
					lowStock: false,
					resaleOpen: true,
					...o,
				},
			],
			perAccountLimit: 4,
		}
	}

	/** Signed in unless a test says otherwise. */
	let auth: ReturnType<typeof createMockAuth>

	/** A fresh screen on the same device (same storage). */
	/** The container of the screen built last (its app-wide services). */
	let container: IContainer

	function build(): TicketsRoute {
		container = createTestContainer(
			Registration.instance(IAuthService, auth),
			Registration.instance(ITicketRpcClient, ticketClient),
			Registration.instance(IWalletPublicKeyRpcClient, keyClient),
			Registration.instance(IConcertRpcClient, concertClient),
			Registration.instance(IWalletStorage, storage),
			Registration.singleton(ITicketWallet, TicketWallet),
			Registration.instance(IScreenWakeLock, wakeLock),
			Registration.instance(IUserStore, userStore),
			Registration.instance(IResaleListingRpcClient, resaleClient),
			Registration.instance(ITicketSaleRpcClient, saleClient),
			Registration.instance(IOrderRpcClient, orderClient),
			Registration.instance(IShareImage, shareImage),
			Registration.instance(IAnalyticsService, analytics),
		)
		container.register(TicketsRoute)
		return container.get(TicketsRoute)
	}

	async function open(): Promise<TicketsRoute> {
		const sut = build()
		sut.loading()
		await vi.waitFor(() => {
			expect(sut.step).not.toBe('loading')
			expect(sut.device).not.toBe('checking')
		})
		return sut
	}

	/** Open the screen online once so this device becomes the entry device. */
	async function prepareOnline(tickets: Ticket[]): Promise<void> {
		ticketClient.list.mockResolvedValueOnce(tickets)
		const first = await open()
		expect(first.device).toBe('ready')
		first.detaching()
	}

	async function currentCode(sut: TicketsRoute) {
		await vi.waitFor(() => expect(sut.session.text).not.toBeNull())
		const decoded = decodeAdmissionCode(sut.session.text ?? '')
		expect(decoded).not.toBeNull()
		return decoded
	}

	beforeEach(() => {
		auth = createMockAuth({ isAuthenticated: true })
		storage = new FakeWalletStorage()
		ticketClient = { list: vi.fn().mockResolvedValue([]) }
		userStore = {
			currentLanguage: 'ja',
			current: {
				id: USER,
				fullName: '山田太郎',
				phoneNumber: '+819012345678',
			},
		}
		serverKey = null
		keyClient = {
			get: vi.fn(async () => serverKey),
			register: vi.fn(async (key: Uint8Array) => {
				const replacedOtherKey =
					serverKey !== null && !sameBytes(serverKey, key)
				serverKey = new Uint8Array(key)
				return { replacedOtherKey }
			}),
		}
		concertClient = {
			get: vi.fn(async (id: string) =>
				protoConcert(id, id === EVENT ? 20 : id === LATER_EVENT ? 27 : 1),
			),
		}
		wakeLock = {
			acquire: vi.fn().mockResolvedValue(undefined),
			release: vi.fn().mockResolvedValue(undefined),
		}
		resaleClient = {
			list: vi.fn().mockResolvedValue([]),
			create: vi.fn(),
			withdraw: vi.fn(),
		}
		saleClient = { listByEvent: vi.fn().mockResolvedValue(NO_TICKET_SALES) }
		orderClient = {
			get: vi.fn(async (id: string) => ({
				id,
				ticketStockId: 'stock-s',
			})),
		}
		shareImage = { share: vi.fn().mockResolvedValue('shared') }
		analytics = { capture: vi.fn() }
		vi.useFakeTimers({
			toFake: [
				'Date',
				'setTimeout',
				'clearTimeout',
				'setInterval',
				'clearInterval',
			],
			shouldAdvanceTime: true,
		})
		vi.setSystemTime(jst(10, 12))
	})

	afterEach(() => {
		vi.useRealTimers()
	})

	describe('tickets grouped by event', () => {
		it('reads one event with its three tickets, each S席 and 未入場', async () => {
			ticketClient.list.mockResolvedValue([
				fanTicket(1),
				fanTicket(2),
				fanTicket(3),
			])
			saleClient.listByEvent.mockResolvedValue(
				salesWith({ state: 'available', resaleOpen: false }),
			)
			const sut = await open()

			expect(sut.step).toBe('loaded')
			expect(sut.groups).toHaveLength(1)
			const [group] = sut.groups
			expect(group.event?.title).toBe('LIVE 20')
			expect(group.event?.venueName).toBe('Shibuya WWW')
			expect(group.tickets).toHaveLength(3)
			expect(sut.personalDetails?.fullName).toBe('山田太郎')
			for (const t of group.tickets) {
				expect(t.state).toBe('not-entered')
				expect(t.userId).toBe(USER)
				expect(t.resaleWithoutConsentProhibited).toBe(true)
				expect(t.seatTypeName).toBe('S席')
				expect(sut.stateLabel(t)).toBe('tickets.state.not-entered')
			}
			// One read per event, not per ticket, and one per Order.
			expect(concertClient.get).toHaveBeenCalledTimes(1)
			expect(orderClient.get).toHaveBeenCalledTimes(1)
		})

		it('lists the nearest event first, past events after upcoming ones', async () => {
			ticketClient.list.mockResolvedValue([
				fanTicket(1, { event: PAST_EVENT }),
				fanTicket(2, { event: LATER_EVENT }),
				fanTicket(3, { event: EVENT }),
			])
			const sut = await open()
			expect(sut.groups.map((g) => g.eventId)).toEqual([
				EVENT,
				LATER_EVENT,
				PAST_EVENT,
			])
		})

		it('shows a refunded ticket as 無効 without a QR code', async () => {
			// @spec components/infrastructure/fan/web/route/tickets "Refunded ticket"
			ticketClient.list.mockResolvedValue([
				fanTicket(1, { status: TicketStatus.VOIDED }),
				fanTicket(2, { event: LATER_EVENT, status: TicketStatus.VOIDED }),
				fanTicket(3, { event: LATER_EVENT }),
			])
			const sut = await open()

			const [voidOnly, mixed] = sut.groups
			expect(voidOnly.tickets[0].state).toBe('void')
			expect(sut.stateLabel(voidOnly.tickets[0])).toBe('tickets.state.void')
			expect(ja.tickets.state.void).toBe('無効')
			expect(sut.offersCode(voidOnly)).toBe(false)

			// In a group with other tickets, the void one is never in the code.
			sut.openCode(mixed)
			expect(sut.presented.map((t) => t.id)).toEqual([ticketId(3)])
			sut.closeCode()
		})

		it('shows the tickets loaded earlier when opened without a connection', async () => {
			// @spec components/infrastructure/fan/web/route/tickets "No signal in the venue"
			ticketClient.list.mockResolvedValueOnce([fanTicket(1), fanTicket(2)])
			const first = await open()
			first.detaching()

			ticketClient.list.mockRejectedValue(offlineError())
			concertClient.get.mockRejectedValue(offlineError())
			const sut = await open()

			expect(sut.step).toBe('loaded')
			expect(sut.offline).toBe(true)
			expect(sut.saveTime).toBeInstanceOf(Date)
			expect(sut.groups[0].event?.title).toBe('LIVE 20')
			expect(sut.groups[0].tickets.map((t) => t.id)).toEqual([
				ticketId(1),
				ticketId(2),
			])
		})

		it('shows the name and phone number saved with the list before the User is read', async () => {
			ticketClient.list.mockResolvedValueOnce([fanTicket(1)])
			const first = await open()
			first.detaching()

			userStore.current = undefined
			ticketClient.list.mockRejectedValue(offlineError())
			concertClient.get.mockRejectedValue(offlineError())
			const sut = await open()

			expect(sut.offline).toBe(true)
			expect(sut.personalDetails?.fullName).toBe('山田太郎')
			expect(sut.personalDetails?.phoneNumber).toBe('+819012345678')
		})

		it('shows the error state when offline with nothing saved', async () => {
			ticketClient.list.mockRejectedValue(offlineError())
			const sut = await open()
			expect(sut.step).toBe('error')
		})

		it('shows the empty state for a fan without tickets', async () => {
			const sut = await open()
			expect(sut.step).toBe('empty')
		})
	})

	describe('the entry device is chosen once and moves only when the fan asks', () => {
		it('makes a phone the entry device without asking when the fan has none, and shows the code offline afterwards', async () => {
			// @spec components/infrastructure/fan/web/route/tickets "First visit on a phone"
			await prepareOnline([fanTicket(1)])

			expect(keyClient.get).toHaveBeenCalledTimes(1)
			expect(keyClient.register).toHaveBeenCalledTimes(1)
			const publicKey = keyClient.register.mock.calls[0][0] as Uint8Array
			expect(publicKey).toHaveLength(65)
			expect(publicKey[0]).toBe(0x04)
			expect(storage.deviceKey?.lastCheck).toBe('entry')
			expect(storage.deviceKey?.keyPair?.privateKey.extractable).toBe(false)

			// Later, in the venue without a connection.
			ticketClient.list.mockRejectedValue(offlineError())
			const sut = await open()
			expect(sut.device).toBe('ready')
			expect(sut.canShowCode).toBe(true)
			sut.openCode(sut.groups[0])
			const code = await currentCode(sut)
			expect(
				await verifies(
					publicKey,
					code?.signature ?? new Uint8Array(),
					code?.signedBytes ?? new Uint8Array(),
				),
			).toBe(true)
			sut.closeCode()
		})

		it('registers nothing when reloaded on the entry device and offers the code', async () => {
			// @spec components/infrastructure/fan/web/route/tickets "Reloading on the entry device"
			await prepareOnline([fanTicket(1)])
			keyClient.register.mockClear()
			keyClient.get.mockClear()

			ticketClient.list.mockResolvedValue([fanTicket(1)])
			const sut = await open()

			expect(keyClient.get).toHaveBeenCalledTimes(1)
			expect(keyClient.register).not.toHaveBeenCalled()
			expect(sut.device).toBe('ready')
			expect(sut.canShowCode).toBe(true)
			expect(sut.movedToThisDevice).toBe(false)
		})

		it('shows the tickets on another device without a QR code and leaves the phone the entry device', async () => {
			// @spec components/infrastructure/fan/web/route/tickets "Viewing on another device"
			const phoneKey = await otherDeviceKey()
			serverKey = phoneKey
			ticketClient.list.mockResolvedValue([fanTicket(1)])

			const pc = await open()

			expect(pc.step).toBe('loaded')
			expect(pc.groups[0].tickets).toHaveLength(1)
			expect(pc.device).toBe('other-device')
			expect(ja.tickets.device.otherDevice).toContain('別の端末')
			expect(pc.canShowCode).toBe(false)
			pc.openCode(pc.groups[0])
			expect(pc.isCodeOpen).toBe(false)
			expect(keyClient.register).not.toHaveBeenCalled()
			expect(serverKey).toEqual(phoneKey)

			expect(pc.canOfferMove).toBe(true)
		})

		it('says the code is set to another device again offline and offers neither the code nor the move', async () => {
			// @spec components/infrastructure/fan/web/route/tickets "Other device without a connection"
			serverKey = await otherDeviceKey()
			ticketClient.list.mockResolvedValueOnce([fanTicket(1)])
			const online = await open()
			expect(online.device).toBe('other-device')
			online.detaching()

			ticketClient.list.mockRejectedValue(offlineError())
			keyClient.get.mockRejectedValue(offlineError())
			const sut = await open()

			expect(sut.offline).toBe(true)
			expect(sut.device).toBe('other-device')
			expect(sut.canShowCode).toBe(false)
			sut.openCode(sut.groups[0])
			expect(sut.isCodeOpen).toBe(false)
			expect(sut.canOfferMove).toBe(false)
			sut.askToUseThisDevice()
			expect(sut.confirmingMove).toBe(false)
			expect(keyClient.register).not.toHaveBeenCalled()
		})

		it('still offers the code on the entry device when the key cannot be read', async () => {
			// @spec components/infrastructure/fan/web/route/tickets "Key cannot be read"
			await prepareOnline([fanTicket(1)])
			keyClient.register.mockClear()

			ticketClient.list.mockResolvedValue([fanTicket(1)])
			keyClient.get.mockRejectedValueOnce(
				new ConnectError('internal', Code.Internal),
			)
			const sut = await open()

			expect(sut.offline).toBe(false)
			expect(sut.device).toBe('ready')
			expect(sut.canShowCode).toBe(true)
			expect(keyClient.register).not.toHaveBeenCalled()
			sut.openCode(sut.groups[0])
			await currentCode(sut)
			sut.closeCode()
		})

		it('moves the entry device to a new phone only after the fan confirms', async () => {
			// @spec components/infrastructure/fan/web/route/tickets "Moving to a new phone"
			const oldPhone = storage
			await prepareOnline([fanTicket(1)])
			const oldKey = serverKey ?? new Uint8Array()

			storage = new FakeWalletStorage()
			keyClient.register.mockClear()
			ticketClient.list.mockResolvedValue([fanTicket(1)])
			const newPhone = await open()
			expect(newPhone.device).toBe('other-device')

			newPhone.askToUseThisDevice()
			expect(newPhone.confirmingMove).toBe(true)
			expect(keyClient.register).not.toHaveBeenCalled()

			await newPhone.confirmUseThisDevice()
			expect(keyClient.register).toHaveBeenCalledTimes(1)
			expect(newPhone.device).toBe('ready')
			expect(newPhone.movedToThisDevice).toBe(true)
			expect(newPhone.confirmingMove).toBe(false)
			expect(ja.tickets.device.movedHere).toContain('この端末でのみ')
			const newKey = serverKey ?? new Uint8Array()
			expect(sameBytes(newKey, oldKey)).toBe(false)

			newPhone.openCode(newPhone.groups[0])
			const code = await currentCode(newPhone)
			expect(
				await verifies(
					newKey,
					code?.signature ?? new Uint8Array(),
					code?.signedBytes ?? new Uint8Array(),
				),
			).toBe(true)
			newPhone.closeCode()

			// A code the old phone still makes no longer verifies with the fan's key.
			const oldPair = oldPhone.deviceKey?.keyPair
			expect(oldPair).toBeTruthy()
			const signed = new Uint8Array([1, 2, 3])
			const oldSignature = new Uint8Array(
				await crypto.subtle.sign(
					SIGN_ALGORITHM,
					oldPair?.privateKey as CryptoKey,
					signed,
				),
			)
			expect(await verifies(newKey, oldSignature, signed)).toBe(false)

			// The old phone, opened online again, is no longer the entry device.
			storage = oldPhone
			const old = await open()
			expect(old.device).toBe('other-device')
			expect(old.canShowCode).toBe(false)
		})

		it('keeps the other device when the fan cancels', async () => {
			serverKey = await otherDeviceKey()
			ticketClient.list.mockResolvedValue([fanTicket(1)])
			const sut = await open()

			sut.askToUseThisDevice()
			sut.cancelMove()
			expect(sut.confirmingMove).toBe(false)
			expect(keyClient.register).not.toHaveBeenCalled()
			expect(sut.device).toBe('other-device')
		})

		it('says the move failed, offers to try again and offers no code', async () => {
			// @spec components/infrastructure/fan/web/route/tickets "Moving fails"
			const phoneKey = await otherDeviceKey()
			serverKey = phoneKey
			ticketClient.list.mockResolvedValue([fanTicket(1)])
			const sut = await open()

			keyClient.register.mockRejectedValueOnce(
				new ConnectError('internal', Code.Internal),
			)
			sut.askToUseThisDevice()
			await sut.confirmUseThisDevice()

			expect(sut.moveFailure).toMatchObject({
				what: 'tickets.device.moveFailed',
				reason: 'failure.service.reason',
			})
			expect(ja.tickets.device.moveFailed).toContain('切り替えられませんでした')
			// The confirmation stays open, so the fan can try again.
			expect(sut.confirmingMove).toBe(true)
			expect(sut.canOfferMove).toBe(true)
			expect(sut.device).toBe('other-device')
			expect(sut.canShowCode).toBe(false)
			sut.openCode(sut.groups[0])
			expect(sut.isCodeOpen).toBe(false)
			expect(serverKey).toEqual(phoneKey)

			// Trying again works.
			await sut.confirmUseThisDevice()
			expect(sut.moveFailure).toBeNull()
			expect(sut.device).toBe('ready')
			expect(sut.movedToThisDevice).toBe(true)
		})

		it('says why this device could not be checked, and checks it again', async () => {
			ticketClient.list.mockResolvedValue([fanTicket(1)])
			keyClient.get.mockRejectedValueOnce(new TypeError('Failed to fetch'))
			const sut = await open()
			expect(sut.device).toBe('failed')
			expect(sut.deviceCause).toBe('noAnswer')
			expect(sut.canShowCode).toBe(false)

			keyClient.get.mockRejectedValueOnce(
				new ConnectError('internal', Code.Internal),
			)
			await sut.checkDeviceAgain()
			expect(sut.device).toBe('failed')
			expect(sut.deviceCause).toBe('service')

			await sut.checkDeviceAgain()
			expect(sut.device).toBe('ready')
			expect(ticketClient.list).toHaveBeenCalledTimes(1)
		})

		it('says a connection is needed once when opened offline on an unprepared phone', async () => {
			// @spec components/infrastructure/fan/web/route/tickets "Not prepared and offline"
			ticketClient.list.mockResolvedValueOnce([fanTicket(1)])
			keyClient.get.mockRejectedValueOnce(offlineError())
			const first = await open()
			expect(first.device).toBe('failed')
			first.detaching()

			ticketClient.list.mockRejectedValue(offlineError())
			const sut = await open()
			expect(sut.device).toBe('needs-connection')
			expect(sut.canShowCode).toBe(false)
			sut.openCode(sut.groups[0])
			expect(sut.isCodeOpen).toBe(false)
			expect(keyClient.register).not.toHaveBeenCalled()
			expect(ja.tickets.device.needsConnection).toContain(
				'一度インターネットに接続',
			)
		})
	})

	describe('one QR code for the tickets entering together', () => {
		it('shows one code for 3名 that changes every 15 seconds', async () => {
			// @spec components/infrastructure/fan/web/route/tickets "Whole group"
			ticketClient.list.mockResolvedValue([
				fanTicket(1),
				fanTicket(2),
				fanTicket(3),
			])
			const sut = await open()
			sut.openCode(sut.groups[0])

			expect(sut.headCount).toBe(3)
			expect(ja.tickets.code.headCount).toBe('{{count}}名')
			const first = await currentCode(sut)
			expect(first?.userId).toBe(USER)
			expect(first?.eventId).toBe(EVENT)
			expect(first?.ticketIds).toEqual([ticketId(1), ticketId(2), ticketId(3)])
			// @spec components/infrastructure/fan/web/global/page-delivery "The entry code is shown once its encoder has loaded"
			// The encoder loads when the code opens, so the image follows it.
			await vi.waitFor(() =>
				expect(sut.codeImage.startsWith('data:image/svg+xml,')).toBe(true),
			)
			const firstText = sut.session.text

			await vi.advanceTimersByTimeAsync(15_000)
			const second = await currentCode(sut)
			expect(sut.session.text).not.toBe(firstText)
			expect((second?.signTime ?? 0) - (first?.signTime ?? 0)).toBe(15)
			sut.closeCode()
		})

		it('keeps the making text while the QR encoder cannot load, and tries again at the next code', async () => {
			// @spec components/infrastructure/fan/web/global/page-delivery "The encoder cannot be loaded"
			const encoder = '../../shared/lib/admission-code/qr-svg'
			ticketClient.list.mockResolvedValue([fanTicket(1)])
			vi.resetModules()
			let attempted = false
			vi.doMock(encoder, () => {
				attempted = true
				throw new Error('chunk missing')
			})
			const sut = await open()
			sut.openCode(sut.groups[0])
			await currentCode(sut)
			await vi.waitFor(() => expect(attempted).toBe(true))
			await vi.advanceTimersByTimeAsync(50)
			expect(sut.codeImage).toBe('')
			sut.closeCode()

			vi.doUnmock(encoder)
			vi.resetModules()
			sut.openCode(sut.groups[0])
			await vi.waitFor(() =>
				expect(sut.codeImage.startsWith('data:image/svg+xml,')).toBe(true),
			)
			sut.closeCode()
		})

		it('presents all three tickets, names the event and its artist, and renders no way to leave one out', async () => {
			// @spec components/infrastructure/fan/web/route/tickets "Whole group"
			// @spec components/infrastructure/fan/web/route/tickets "No ticket left out"
			ticketClient.list.mockResolvedValue([
				fanTicket(1),
				fanTicket(2),
				fanTicket(3),
			])
			const fixture = await createFixture(
				'<tickets-route component.ref="route"></tickets-route>',
				class Host {
					public route!: TicketsRoute
				},
				[
					I18nConfiguration.customize((o) => {
						o.initOptions = {
							lng: 'ja',
							resources: { ja: { translation: ja } },
						}
					}),
					TicketsRoute,
					BottomSheetStub,
					Registration.instance(IAuthService, auth),
					Registration.instance(ITicketRpcClient, ticketClient),
					Registration.instance(IWalletPublicKeyRpcClient, keyClient),
					Registration.instance(IConcertRpcClient, concertClient),
					Registration.instance(IWalletStorage, storage),
					Registration.singleton(ITicketWallet, TicketWallet),
					Registration.instance(IScreenWakeLock, wakeLock),
					Registration.instance(IUserStore, userStore),
					Registration.instance(IResaleListingRpcClient, resaleClient),
					Registration.instance(ITicketSaleRpcClient, saleClient),
					Registration.instance(IOrderRpcClient, orderClient),
					Registration.instance(IAnalyticsService, analytics),
				],
			).started
			const sut = fixture.component.route
			// The router calls loading(); the fixture has no router.
			sut.loading()
			await vi.waitFor(() => expect(sut.device).toBe('ready'))

			sut.openCode(sut.groups[0])
			const code = await currentCode(sut)
			await tasksSettled()

			expect(sut.headCount).toBe(3)
			expect(code?.ticketIds).toEqual([ticketId(1), ticketId(2), ticketId(3)])
			const sheet = fixture.appHost.querySelector('.tickets-code')
			expect(sheet?.textContent).toContain('3名')
			// Which event it is for: the title and the artist.
			expect(
				sheet?.querySelector('[data-testid="tickets-code-event"]')?.textContent,
			).toBe('LIVE 20')
			expect(
				sheet?.querySelector('[data-testid="tickets-code-artist"]')
					?.textContent,
			).toBe('米津玄師')
			const presented = [
				...(sheet?.querySelectorAll('.tickets-code-tickets li') ?? []),
			].map((li) => li.textContent?.trim())
			expect(presented).toEqual(['チケット 1', 'チケット 2', 'チケット 3'])
			// Nothing in the sheet can take a ticket out of the code.
			expect(
				sheet?.querySelectorAll('input, select, [role="checkbox"]'),
			).toHaveLength(0)
			const buttons = [...(sheet?.querySelectorAll('button') ?? [])]
			expect(buttons.map((b) => b.textContent?.trim())).toEqual([
				ja.tickets.code.close,
			])

			sut.closeCode()
			await fixture.stop(true)
		})

		it('never presents more than 10 tickets', async () => {
			ticketClient.list.mockResolvedValue(
				Array.from({ length: 12 }, (_, i) => fanTicket(i + 1)),
			)
			const sut = await open()
			sut.openCode(sut.groups[0])
			expect(sut.headCount).toBe(10)
			const code = await currentCode(sut)
			expect(code?.ticketIds).toEqual(
				Array.from({ length: 10 }, (_, i) => ticketId(i + 1)),
			)
			sut.closeCode()
		})

		it('makes and rotates the code without a connection', async () => {
			// @spec components/infrastructure/fan/web/route/tickets "Shown without a connection"
			await prepareOnline([fanTicket(1), fanTicket(2)])
			ticketClient.list.mockRejectedValue(offlineError())
			concertClient.get.mockRejectedValue(offlineError())
			const sut = await open()
			expect(sut.offline).toBe(true)

			sut.openCode(sut.groups[0])
			const first = await currentCode(sut)
			expect(first?.ticketIds).toHaveLength(2)
			await vi.advanceTimersByTimeAsync(15_000)
			const second = await currentCode(sut)
			expect(second?.signTime).toBe((first?.signTime ?? 0) + 15)
			// Polling for admissions failed quietly; the code stays.
			expect(sut.session.text).not.toBeNull()
			sut.closeCode()
		})

		it('keeps the display awake while the code is shown and lets it sleep on close', async () => {
			// @spec components/infrastructure/fan/web/route/tickets "Screen stays on"
			ticketClient.list.mockResolvedValue([fanTicket(1)])
			const sut = await open()
			sut.openCode(sut.groups[0])
			expect(wakeLock.acquire).toHaveBeenCalledTimes(1)

			await vi.advanceTimersByTimeAsync(2 * 60_000)
			expect(wakeLock.release).not.toHaveBeenCalled()
			// Still showing a fresh code after 2 minutes.
			await currentCode(sut)

			sut.closeCode()
			expect(wakeLock.release).toHaveBeenCalledTimes(1)
			expect(sut.session.text).toBeNull()
		})

		it('shows tickets admitted while the code is shown as 入場済み with the admitted time', async () => {
			// @spec components/infrastructure/fan/web/route/tickets "After entry"
			ticketClient.list.mockResolvedValue([fanTicket(1), fanTicket(2)])
			const sut = await open()
			sut.openCode(sut.groups[0])
			await currentCode(sut)

			ticketClient.list.mockResolvedValue([
				fanTicket(1, { admitted: jst(10, 12, 0, 3) }),
				fanTicket(2, { admitted: jst(10, 12, 0, 3) }),
			])
			await vi.advanceTimersByTimeAsync(5_000)
			await vi.waitFor(() =>
				expect(sut.groups[0].tickets.every((t) => t.state === 'entered')).toBe(
					true,
				),
			)
			const [t1] = sut.groups[0].tickets
			expect(sut.stateLabel(t1)).toBe('tickets.state.entered')
			expect(ja.tickets.state.entered).toBe('入場済み')
			expect(sut.admitted(t1)).toBe('11月10日(火) 12:00')
			// Nothing is left to enter, so no code is shown.
			expect(sut.headCount).toBe(0)
			expect(ja.tickets.code.allEntered).toContain('入場済み')
			expect(sut.session.text).toBeNull()
			sut.closeCode()
		})

		it('withdraws the code when closed or when the screen leaves', async () => {
			ticketClient.list.mockResolvedValue([fanTicket(1)])
			const sut = await open()
			sut.openCode(sut.groups[0])
			await currentCode(sut)
			sut.detaching()
			expect(sut.isCodeOpen).toBe(false)
			expect(sut.session.text).toBeNull()
			expect(wakeLock.release).toHaveBeenCalled()
		})
	})

	describe('virtual ticket', () => {
		/** The screen rendered with its sheets passed through. */
		async function render() {
			const fixture = await createFixture(
				'<tickets-route component.ref="route"></tickets-route>',
				class Host {
					public route!: TicketsRoute
				},
				[
					I18nConfiguration.customize((o) => {
						o.initOptions = {
							lng: 'ja',
							resources: { ja: { translation: ja } },
						}
					}),
					TicketsRoute,
					VirtualTicket,
					AdmissionStamp,
					BottomSheetStub,
					Registration.instance(IAuthService, auth),
					Registration.instance(ITicketRpcClient, ticketClient),
					Registration.instance(IWalletPublicKeyRpcClient, keyClient),
					Registration.instance(IConcertRpcClient, concertClient),
					Registration.instance(IWalletStorage, storage),
					Registration.singleton(ITicketWallet, TicketWallet),
					Registration.instance(IScreenWakeLock, wakeLock),
					Registration.instance(IUserStore, userStore),
					Registration.instance(IResaleListingRpcClient, resaleClient),
					Registration.instance(ITicketSaleRpcClient, saleClient),
					Registration.instance(IOrderRpcClient, orderClient),
					Registration.instance(IShareImage, shareImage),
					Registration.instance(IAnalyticsService, analytics),
				],
			).started
			const sut = fixture.component.route
			sut.loading()
			await vi.waitFor(() => {
				expect(sut.step).toBe('loaded')
				expect(sut.device).not.toBe('checking')
			})
			await tasksSettled()
			const $ = <T extends Element = HTMLElement>(testId: string) =>
				fixture.appHost.querySelector<T>(`[data-testid="${testId}"]`)
			const $$ = (testId: string) => [
				...fixture.appHost.querySelectorAll<HTMLElement>(
					`[data-testid="${testId}"]`,
				),
			]
			return { fixture, sut, $, $$ }
		}

		/** Let the next poll read the given tickets. */
		async function nextPoll(tickets: Ticket[]): Promise<void> {
			ticketClient.list.mockResolvedValue(tickets)
			await vi.advanceTimersByTimeAsync(ADMISSION_POLL_MS)
		}

		const text = (el: Element | null) => el?.textContent?.trim()
		const confetti = (host: Element) => host.querySelectorAll('.confetti')

		// @spec components/infrastructure/fan/web/route/tickets "Where and when"
		// @spec components/infrastructure/fan/web/route/tickets "Ten days before"
		it('counts the days and orders the details under the stage', async () => {
			ticketClient.list.mockResolvedValue([fanTicket(1)])
			const { fixture, $ } = await render()

			expect(text($('tickets-countdown'))).toBe('あと10日!')
			// Under the stage: date, venue, times, map, calendar, then the button.
			const order = [
				'event-date',
				'event-venue',
				'event-times',
				'event-maps',
				'add-to-calendar',
				'tickets-show-code',
			].map((id) => $(id))
			for (const [i, el] of order.slice(1).entries()) {
				expect(
					el &&
						order[i]?.compareDocumentPosition(el) &
							Node.DOCUMENT_POSITION_FOLLOWING,
				).toBeTruthy()
			}
			expect(text($('tickets-show-code'))).toBe('入場用QRコードを出す')
			expect(text($('tickets-line'))).toBe('タップして券を見る')
			expect($('tickets-stamp')).toBeNull()
			expect(confetti(fixture.appHost)).toHaveLength(0)
		})

		// @spec components/infrastructure/fan/web/route/tickets "The day of the event"
		// @spec components/infrastructure/fan/web/route/tickets "Wording on the day"
		// @spec components/infrastructure/fan/web/route/tickets "Refunded ticket on the day"
		// @spec components/infrastructure/fan/web/route/tickets "Confetti on the day"
		it('greets the day of the event with its wording and confetti', async () => {
			vi.setSystemTime(jst(20, 10))
			ticketClient.list.mockResolvedValue([
				fanTicket(1),
				fanTicket(2, { status: TicketStatus.VOIDED }),
			])
			const { fixture, $, $$ } = await render()

			expect(text($('tickets-countdown'))).toBe('ついに当日!!')
			expect(text($('tickets-show-code'))).toBe('QRコードを出して入場!')
			const [usable, refunded] = $$('tickets-row')
			expect(text(usable.querySelector('[data-testid="tickets-line"]'))).toBe(
				'入口でQRを見せてね',
			)
			expect(refunded.querySelector('[data-testid="tickets-line"]')).toBeNull()
			expect(confetti(fixture.appHost).length).toBeGreaterThan(0)

			// A tap on the label bursts it again.
			const first = confetti(fixture.appHost)[0]
			$('tickets-countdown')?.click()
			await tasksSettled()
			expect(confetti(fixture.appHost)[0]).not.toBe(first)
		})

		// @spec components/infrastructure/fan/web/route/tickets "After entry"
		// @spec components/infrastructure/fan/web/route/tickets "Entered ticket"
		it('stamps an event the fan has entered', async () => {
			vi.setSystemTime(jst(20, 20))
			ticketClient.list.mockResolvedValue([
				fanTicket(1, { admitted: jst(20, 18) }),
			])
			const { fixture, $ } = await render()

			expect(text($('tickets-countdown'))).toBe('参戦済み')
			expect(text($('tickets-stamp'))).toBe('入場済')
			expect(text($('tickets-line'))).toBe('思い出を見る')
			expect(confetti(fixture.appHost)).toHaveLength(0)
		})

		// @spec components/infrastructure/fan/web/route/tickets "Every ticket refunded or resold"
		it('gives no label to an event with nothing left to use', async () => {
			vi.setSystemTime(jst(20, 10))
			ticketClient.list.mockResolvedValue([
				fanTicket(1, { status: TicketStatus.VOIDED }),
			])
			const { $ } = await render()

			expect($('tickets-countdown')).toBeNull()
			expect($('tickets-stamp')).toBeNull()
			expect($('tickets-line')).toBeNull()
		})

		const motions = (host: Element) =>
			[...host.querySelectorAll('.tickets-event')].map((el) =>
				el.getAttribute('data-motion'),
			)

		// @spec components/infrastructure/fan/web/route/tickets "Two upcoming events"
		it('moves only the nearer of two upcoming stages', async () => {
			ticketClient.list.mockResolvedValue([
				fanTicket(1),
				fanTicket(2, { event: LATER_EVENT }),
			])
			const { fixture } = await render()

			expect(motions(fixture.appHost)).toEqual(['running', 'off'])
		})

		// @spec components/infrastructure/fan/web/route/tickets "Animation off"
		it('stands still on the day with Animation off', async () => {
			vi.setSystemTime(jst(20, 10))
			localStorage.setItem(StorageKeys.animation, 'off')
			ticketClient.list.mockResolvedValue([fanTicket(1)])
			const { fixture, $ } = await render()

			expect(motions(fixture.appHost)).toEqual(['off'])
			expect($('tickets-countdown')?.tagName).toBe('P')
			expect(confetti(fixture.appHost)).toHaveLength(0)
			localStorage.setItem(StorageKeys.animation, 'on')
		})

		it('shows the event with its artist, title, details and entry-code button, then one row per ticket without personal details', async () => {
			// @spec components/infrastructure/fan/web/route/tickets "Fan opens their tickets"
			// @spec components/infrastructure/fan/web/route/tickets "The artist is named"
			ticketClient.list.mockResolvedValue([
				fanTicket(1),
				fanTicket(2),
				fanTicket(3),
			])
			saleClient.listByEvent.mockResolvedValue(
				salesWith({ state: 'available', resaleOpen: false }),
			)
			const { fixture, $, $$ } = await render()

			const events = fixture.appHost.querySelectorAll('.tickets-event')
			expect(events).toHaveLength(1)
			const [event] = events
			const heading = event.querySelector('h2')
			expect(heading?.textContent?.trim()).toBe('LIVE 20')
			expect(event.getAttribute('aria-labelledby')).toBe(heading?.id)
			// The artist and the title are over the stage, the artist first.
			const artist = $('tickets-event-artist')
			expect(artist?.textContent?.trim()).toBe('米津玄師')
			expect(
				heading &&
					artist &&
					artist.compareDocumentPosition(heading) &
						Node.DOCUMENT_POSITION_FOLLOWING,
			).toBeTruthy()
			// Date, times and venue with the map and calendar links.
			expect($('event-date')?.textContent?.trim()).toBe('11/20(金)')
			expect($('event-times')?.textContent).toContain('17:30')
			expect($('event-times')?.textContent).toContain('18:30')
			expect($('event-venue')?.textContent?.trim()).toBe('Shibuya WWW')
			expect($('event-prefecture')?.textContent?.trim()).toBe('東京都')
			expect($<HTMLAnchorElement>('event-maps')?.href).toContain(
				'google.com/maps',
			)
			const calendar = new URL(
				$<HTMLAnchorElement>('add-to-calendar')?.href ?? '',
			)
			expect(calendar.searchParams.get('dates')).toBe(
				'20261120T183000/20261120T203000',
			)
			// The entry-code button, above the rows.
			const code = $('tickets-show-code')
			const list = event.querySelector('.tickets-rows')
			expect(code?.textContent?.trim()).toBe(ja.tickets.code.show)
			expect(
				code &&
					list &&
					code.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING,
			).toBeTruthy()

			// Three rows, each S席 and 未入場, with none of the face's details.
			const rows = $$('tickets-row')
			expect(rows).toHaveLength(3)
			for (const row of rows) {
				expect(
					row.querySelector('[data-testid="tickets-seat-type"]')?.textContent,
				).toBe('S席')
				expect(
					row
						.querySelector('[data-testid="tickets-state"]')
						?.textContent?.trim(),
				).toBe('未入場')
				expect(row.querySelectorAll('button')).toHaveLength(1)
			}
			const listText = list?.textContent ?? ''
			for (const absent of [
				'山田太郎',
				'090-1234-5678',
				ja.tickets.resaleProhibited,
				ja.tickets.field.noSeat,
			]) {
				expect(listText).not.toContain(absent)
			}
			// No visible 「チケット N」: the position is only in the button's
			// hidden name.
			for (const row of rows) {
				const visible = [
					...row.querySelectorAll('span:not(.visually-hidden)'),
				].map((el) => el.textContent ?? '')
				expect(visible.join(' ')).not.toContain('チケット')
			}
			// Nor any of a ticket's actions: no resale, no order link.
			expect(event.querySelectorAll('a[href^="/orders/"]')).toHaveLength(0)
			expect(event.textContent).not.toContain(ja.tickets.resale.list)
			expect(event.textContent).not.toContain(ja.tickets.resale.onlyWhenSoldOut)
			await fixture.stop(true)
		})

		it('opens the tapped ticket as a virtual ticket with the QR code button below the face', async () => {
			// @spec components/infrastructure/fan/web/route/tickets "Fan taps a ticket"
			// @spec components/entity/ticket "Issued ticket face"
			ticketClient.list.mockResolvedValue([fanTicket(1), fanTicket(2)])
			saleClient.listByEvent.mockResolvedValue(
				salesWith({ state: 'available', resaleOpen: false }),
			)
			const { fixture, sut, $, $$ } = await render()
			expect($('tickets-virtual')).toBeNull()

			// A tap anywhere on the row: here on its seat type's name.
			$$('tickets-row')[1]
				.querySelector('.tickets-row-seat')
				?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
			await vi.waitFor(() => expect(sut.isTicketOpen).toBe(true))
			await tasksSettled()

			expect(sut.openedTicket?.id).toBe(ticketId(2))
			const sheet = $('tickets-virtual')
			const face = sheet?.querySelector('.virtual-ticket')
			const text = (face?.textContent ?? '').replace(/\s+/g, ' ')
			expect(face?.querySelector('img')?.getAttribute('src')).toBe(COVER_URL)
			for (const item of [
				'LIVE 20',
				'Shibuya WWW',
				'東京都',
				'17:30',
				'18:30',
				'S席',
				'指定なし',
			]) {
				expect(text).toContain(item)
			}
			// The front holds no personal details; they are on the back, with
			// the two statements of a 特定興行入場券.
			expect(text).not.toContain('山田太郎')
			expect(text).not.toContain('090-1234-5678')
			const back = (
				sheet?.querySelector('.ticket-back')?.textContent ?? ''
			).replace(/\s+/g, ' ')
			for (const item of [
				'山田太郎',
				'090-1234-5678',
				// The event's date and venue, and no seat.
				'11月20日',
				'Shibuya WWW',
				'指定なし',
				ja.tickets.virtual.noResale,
				ja.tickets.virtual.verified,
			]) {
				expect(back).toContain(item)
			}
			expect(face?.querySelector('admission-stamp')).toBeNull()
			// The QR code button sits below the face, outside it.
			const code = $('tickets-virtual-code')
			expect(code).not.toBeNull()
			expect(face?.contains(code)).toBe(false)
			expect(
				face &&
					code &&
					face.compareDocumentPosition(code) & Node.DOCUMENT_POSITION_FOLLOWING,
			).toBeTruthy()
			expect($('tickets-virtual-share')?.textContent?.trim()).toBe('画像を共有')

			// The QR code opens from there, in place of the virtual ticket.
			code?.click()
			expect(sut.isTicketOpen).toBe(false)
			expect(sut.isCodeOpen).toBe(true)
			sut.closeCode()
			await fixture.stop(true)
		})

		it("opens the virtual ticket from the keyboard through the row's button, named by its seat type, state, position and title", async () => {
			ticketClient.list.mockResolvedValue([fanTicket(1), fanTicket(2)])
			saleClient.listByEvent.mockResolvedValue(salesWith())
			const { fixture, sut, $$ } = await render()
			const button = $$('tickets-open-virtual')[1]
			expect(button?.tagName).toBe('BUTTON')
			const name = (button?.textContent ?? '').replace(/\s+/g, ' ').trim()
			expect(name).toBe(
				'S席 タップして券を見る 未入場 LIVE 20 のチケット 2 をバーチャルチケットで見る',
			)
			button?.click()
			await vi.waitFor(() => expect(sut.openedTicket?.id).toBe(ticketId(2)))
			await fixture.stop(true)
		})

		it('opens the entry code from the list without opening a virtual ticket', async () => {
			// @spec components/infrastructure/fan/web/route/tickets "Tapping a button in the list"
			ticketClient.list.mockResolvedValue([fanTicket(1)])
			const { fixture, sut, $ } = await render()

			$('tickets-show-code')?.click()
			await tasksSettled()

			expect(sut.isCodeOpen).toBe(true)
			expect(sut.isTicketOpen).toBe(false)
			expect($('tickets-virtual')).toBeNull()
			sut.closeCode()
			await fixture.stop(true)
		})

		it("shows the User's new phone number on the back of the virtual ticket", async () => {
			// @spec components/infrastructure/fan/web/route/tickets "Fan corrected their phone number"
			// @spec components/entity/ticket "User corrects their details"
			// The list is saved on this device with the old number first.
			await prepareOnline([fanTicket(1), fanTicket(2)])
			ticketClient.list.mockResolvedValue([fanTicket(1), fanTicket(2)])
			userStore.current = {
				id: USER,
				fullName: '山田太郎',
				phoneNumber: '+818011112222',
			}
			const { fixture, sut, $ } = await render()
			$('tickets-open-virtual')?.click()
			await vi.waitFor(() => expect(sut.isTicketOpen).toBe(true))
			await tasksSettled()

			$('virtual-ticket-flip')?.click()
			await tasksSettled()
			expect(
				$('tickets-virtual')
					?.querySelector('.virtual-ticket-card')
					?.getAttribute('data-side'),
			).toBe('back')
			expect($('virtual-ticket-full-name')?.textContent?.trim()).toBe(
				'山田太郎',
			)
			expect($('virtual-ticket-phone-number')?.textContent?.trim()).toBe(
				'080-1111-2222',
			)
			await fixture.stop(true)
		})

		it('closes the code and presses the stamp on the first ticket when every presented ticket is admitted', async () => {
			// @spec components/infrastructure/fan/web/route/tickets "Admitted while the code is shown"
			ticketClient.list.mockResolvedValue([fanTicket(1), fanTicket(2)])
			saleClient.listByEvent.mockResolvedValue(
				salesWith({ state: 'available', resaleOpen: false }),
			)
			const { fixture, sut, $ } = await render()
			sut.openCode(sut.groups[0])
			await currentCode(sut)

			await nextPoll([
				fanTicket(1, { admitted: jst(10, 12, 0, 3) }),
				fanTicket(2, { admitted: jst(10, 12, 0, 3) }),
			])
			await vi.waitFor(() => expect(sut.isTicketOpen).toBe(true))
			await tasksSettled()

			expect(sut.isCodeOpen).toBe(false)
			expect(sut.session.text).toBeNull()
			expect(wakeLock.release).toHaveBeenCalled()
			expect(sut.openedTicket?.id).toBe(ticketId(1))
			// The re-read keeps the seat type read from the ticket's Order.
			expect(sut.openedTicket?.seatTypeName).toBe('S席')
			expect($('virtual-ticket-seat-type')?.textContent).toBe('S席')
			// A stamp to be pressed appears once the drawing has settled.
			await vi.waitFor(() => expect($('virtual-ticket-stamp')).not.toBeNull(), {
				timeout: 10_000,
			})
			const stamp = $('virtual-ticket-stamp')
			expect(stamp?.getAttribute('data-stamp')).toBe('press')
			expect(stamp?.textContent).toContain('入場済')
			// The stamp carries the event's date, not the admit time.
			expect(stamp?.querySelector('time')).toBeNull()

			// Once the animation has played, this device remembers it.
			const end = new Event('animationend', { bubbles: true })
			Object.defineProperty(end, 'animationName', {
				value: 'admission-stamp-press',
			})
			stamp?.dispatchEvent(end)
			await vi.waitFor(() =>
				expect(storage.stampedIds.has(ticketId(1))).toBe(true),
			)
			expect(storage.stampedIds.has(ticketId(2))).toBe(false)
			await fixture.stop(true)
		})

		it('keeps the code open for the rest when only some are admitted', async () => {
			// @spec components/infrastructure/fan/web/route/tickets "Only some admitted"
			ticketClient.list.mockResolvedValue([
				fanTicket(1),
				fanTicket(2),
				fanTicket(3),
			])
			const sut = await open()
			sut.openCode(sut.groups[0])
			await currentCode(sut)

			await nextPoll([
				fanTicket(1, { admitted: jst(10, 12, 0, 3) }),
				fanTicket(2),
				fanTicket(3),
			])
			await vi.waitFor(() => expect(sut.headCount).toBe(2))

			expect(sut.isCodeOpen).toBe(true)
			expect(sut.presented.map((t) => t.id)).toEqual([ticketId(2), ticketId(3)])
			expect(sut.isTicketOpen).toBe(false)
			sut.closeCode()
		})

		it('opens the virtual ticket with the stamp at rest when admitted with reduced motion', async () => {
			// @spec components/infrastructure/fan/web/route/tickets "Reduced motion"
			vi.spyOn(window, 'matchMedia').mockImplementation(
				(query: string) =>
					({
						matches: query.includes('reduce'),
						media: query,
						addEventListener: () => {},
					}) as unknown as MediaQueryList,
			)
			ticketClient.list.mockResolvedValue([fanTicket(1)])
			const { fixture, sut, $ } = await render()
			sut.openCode(sut.groups[0])
			await currentCode(sut)

			await nextPoll([fanTicket(1, { admitted: jst(10, 12, 0, 3) })])
			await vi.waitFor(() => expect(sut.isTicketOpen).toBe(true))
			await tasksSettled()

			expect(sut.isCodeOpen).toBe(false)
			const stamp = $('virtual-ticket-stamp')
			expect(stamp?.getAttribute('data-stamp')).toBe('rest')
			expect(stamp?.textContent).toContain('入場済')
			vi.restoreAllMocks()
			await fixture.stop(true)
		})

		it('presses the stamp the first time a ticket admitted elsewhere is opened, and only then', async () => {
			// @spec components/infrastructure/fan/web/route/tickets "Admitted without the code on screen"
			// @spec components/infrastructure/fan/web/route/tickets "Opened again"
			ticketClient.list.mockResolvedValue([
				fanTicket(1, { admitted: jst(10, 11, 30) }),
			])
			const sut = await open()
			const [group] = sut.groups

			await sut.openTicket(group, group.tickets[0])
			expect(sut.pressStamp).toBe(true)
			sut.onStampPressed()
			await vi.waitFor(() =>
				expect(storage.stampedIds.has(ticketId(1))).toBe(true),
			)
			sut.closeTicket()

			// A later visit on the same device shows the stamp at rest.
			sut.detaching()
			const later = await open()
			await later.openTicket(later.groups[0], later.groups[0].tickets[0])
			expect(later.pressStamp).toBe(false)
		})

		it('presses the stamp again after the fan signs out and in', async () => {
			// @spec components/infrastructure/fan/web/route/tickets "Signed out and in again"
			ticketClient.list.mockResolvedValue([
				fanTicket(1, { admitted: jst(10, 11, 30) }),
			])
			const sut = await open()
			await sut.openTicket(sut.groups[0], sut.groups[0].tickets[0])
			expect(sut.pressStamp).toBe(true)
			sut.onStampPressed()
			await vi.waitFor(() =>
				expect(storage.stampedIds.has(ticketId(1))).toBe(true),
			)

			// Sign-out, as the app publishes it.
			container.get(IEventAggregator).publish(new SignedOut('signed_out'))
			await vi.waitFor(() => expect(storage.stampedIds.size).toBe(0))
			sut.detaching()

			// Signed in again on the same device.
			const again = await open()
			await again.openTicket(again.groups[0], again.groups[0].tickets[0])
			expect(again.pressStamp).toBe(true)
		})

		it('shares the open face, and says so when the image cannot be made', async () => {
			ticketClient.list.mockResolvedValue([fanTicket(1)])
			const { fixture, sut, $ } = await render()
			$('tickets-open-virtual')?.click()
			await vi.waitFor(() => expect(sut.isTicketOpen).toBe(true))
			await tasksSettled()

			$('tickets-virtual-share')?.click()
			await vi.waitFor(() => expect(shareImage.share).toHaveBeenCalledTimes(1))
			// The front, with its art as a picture (none here: no WebGL).
			const [face, art] = shareImage.share.mock.calls[0]
			expect((face as HTMLElement).classList.contains('ticket-front')).toBe(
				true,
			)
			expect(art).toBeNull()
			expect(sut.shareFailure).toBeNull()

			shareImage.share.mockRejectedValueOnce(new Error('decode failed'))
			analytics.capture.mockClear()
			await sut.shareTicket()
			await tasksSettled()
			// An image that could not be made was not shared.
			expect(analytics.capture).not.toHaveBeenCalled()
			const note = $('tickets-virtual')?.querySelector('failure-note')
			expect(note?.textContent).toContain(ja.sharePreview.shareFailed)
			expect(note?.textContent).toContain(ja.failure.service.reason)
			await fixture.stop(true)
		})

		it('tells a failed share in a snack when the ticket was closed meanwhile', async () => {
			ticketClient.list.mockResolvedValue([fanTicket(1)])
			const { fixture, sut } = await render()
			const snacks: Snack[] = []
			fixture.container
				.get(IEventAggregator)
				.subscribe(Snack, (snack) => snacks.push(snack))
			await sut.openTicket(sut.groups[0], sut.groups[0].tickets[0])
			await tasksSettled()
			let fail = (_: Error) => {}
			shareImage.share.mockReturnValueOnce(
				new Promise((_, reject) => {
					fail = reject
				}),
			)

			const shared = sut.shareTicket()
			await vi.waitFor(() => expect(shareImage.share).toHaveBeenCalled())
			sut.closeTicket()
			fail(new Error('decode failed'))
			await shared

			expect(sut.shareFailure).toBeNull()
			expect(snacks.map((s) => s.message)).toEqual([
				ja.sharePreview.shareFailed,
			])
			await fixture.stop(true)
		})
		it.each([
			['shared', 'completed'],
			['cancelled', 'cancelled'],
			['downloaded', 'downloaded'],
		])(
			'@spec components/infrastructure/fan/web/route/tickets "Ticket image shared" (%s)',
			async (result, outcome) => {
				shareImage.share.mockResolvedValue(result)
				ticketClient.list.mockResolvedValue([fanTicket(1)])
				const { fixture, sut, $ } = await render()
				$('tickets-open-virtual')?.click()
				await vi.waitFor(() => expect(sut.isTicketOpen).toBe(true))
				await tasksSettled()

				await sut.shareTicket()

				expect(analytics.capture.mock.calls).toEqual([
					['ticket.image.shared', { event_id: sut.groups[0].eventId, outcome }],
				])
				await fixture.stop(true)
			},
		)

		it('keeps the design the fan picks for a ticket on this device', async () => {
			// @spec components/infrastructure/fan/web/route/tickets "Design kept on the device"
			localStorage.removeItem(StorageKeys.ticketPresets)
			ticketClient.list.mockResolvedValue([fanTicket(1)])
			const { fixture, sut, $ } = await render()
			const cardPreset = () =>
				$('tickets-virtual')
					?.querySelector('.virtual-ticket-card')
					?.getAttribute('data-preset')
			$('tickets-open-virtual')?.click()
			await vi.waitFor(() => expect(sut.isTicketOpen).toBe(true))
			await tasksSettled()
			expect(cardPreset()).toBe('default')

			$('tickets-virtual')
				?.querySelector<HTMLElement>(
					'[data-testid="virtual-ticket-preset"][data-preset="rock"]',
				)
				?.click()
			await tasksSettled()
			expect(cardPreset()).toBe('rock')
			expect(loadTicketPreset(ticketId(1))).toBe('rock')

			// Closed and opened again, the ticket is in the picked design.
			sut.closeTicket()
			await tasksSettled()
			$('tickets-open-virtual')?.click()
			await vi.waitFor(() => expect(sut.isTicketOpen).toBe(true))
			await tasksSettled()
			expect(cardPreset()).toBe('rock')

			// Sign-out removes what the device kept (user-store.spec.ts); the
			// ticket then opens in the standard design again.
			sut.closeTicket()
			await tasksSettled()
			clearTicketPresets()
			$('tickets-open-virtual')?.click()
			await vi.waitFor(() => expect(sut.isTicketOpen).toBe(true))
			await tasksSettled()
			expect(cardPreset()).toBe('default')
			await fixture.stop(true)
		})
	})

	describe('official resale', () => {
		/** event-1's S席 stock at 5000 yen, sold out with its resale open. */
		function firstCome(o: Partial<TicketStock> = {}): EventTicketSales {
			return salesWith(o)
		}

		/** fan's listing of ticket i, priced 5000 yen. */
		function listing(i: number, o: Partial<ResaleListing> = {}): ResaleListing {
			return {
				id: `listing-${i}`,
				ticketId: ticketId(i),
				ticketStockId: 'stock-s',
				price: 5000,
				fee: 500,
				refundAmount: 4500,
				status: 'listed',
				createTime: jst(9, 12),
				closeTime: jst(20, 14, 30),
				...o,
			}
		}

		it("states the resale deadline of a show abroad at the venue's time", async () => {
			// @spec components/infrastructure/fan/web/route/tickets "Resale deadline of an event abroad"
			ticketClient.list.mockResolvedValue([fanTicket(1)])
			saleClient.listByEvent.mockResolvedValue(firstCome())
			concertClient.get.mockImplementation(async (id: string) =>
				protoConcert(id, 20, {
					zone: 'Europe/London',
					date: { year: 2027, month: 2, day: 20 },
				}),
			)
			const sut = await open()

			expect(sut.listingDeadlineLabel(sut.groups[0])).toBe(
				'2月20日(土) 12:00 ロンドン時間（日本時間 21:00）',
			)
		})

		it('lists a ticket after showing the price, fee and refund', async () => {
			// @spec components/infrastructure/fan/web/route/tickets "Fan lists a ticket"
			ticketClient.list.mockResolvedValue([fanTicket(1), fanTicket(2)])
			saleClient.listByEvent.mockResolvedValue(firstCome())
			resaleClient.create.mockResolvedValue(listing(1))
			const sut = await open()
			const group = sut.groups[0]
			const [first, second] = group.tickets

			expect(sut.offersListing(first)).toBe(true)
			sut.askToList(group, first)
			expect(sut.isListingOpen).toBe(true)
			const price = sut.listingPrice(sut.listingTicket)
			expect(sut.yen(price)).toBe('5,000')
			expect(sut.yen(sut.listingFee(price))).toBe('500')
			expect(sut.yen(price - sut.listingFee(price))).toBe('4,500')
			// The event starts at 18:30, so listing closes 4 hours before it.
			expect(sut.listingDeadlineLabel(sut.listingGroup)).toBe(
				'11月20日(金) 14:30',
			)
			expect(ja.tickets.resale.termRefund).toContain('購入時のカード')
			expect(ja.tickets.resale.termNotGuaranteed).toContain('保証はありません')
			expect(ja.tickets.resale.termWithdraw).toContain(
				'売れるか出品の受付が終わるまで',
			)
			expect(ja.tickets.resale.termInvalid).toContain('入場に使えなくなります')

			await sut.confirmListing()

			expect(resaleClient.create).toHaveBeenCalledWith(
				ticketId(1),
				expect.anything(),
			)
			expect(sut.isListingOpen).toBe(false)
			expect(sut.shownState(first)).toBe('listed')
			expect(sut.stateLabel(first)).toBe('tickets.state.listed')
			expect(ja.tickets.state.listed).toBe('出品中')
			expect(sut.shownState(second)).toBe('not-entered')
		})

		it('offers no listing for an event that never sold out and says why', async () => {
			// @spec components/infrastructure/fan/web/route/tickets "Event not sold out"
			ticketClient.list.mockResolvedValue([fanTicket(1)])
			saleClient.listByEvent.mockResolvedValue(
				firstCome({ state: 'available', resaleOpen: false }),
			)
			const sut = await open()
			const group = sut.groups[0]

			expect(sut.offersListing(group.tickets[0])).toBe(false)
			expect(sut.explainsNoResale(group, group.tickets[0])).toBe(true)
			expect(ja.tickets.resale.onlyWhenSoldOut).toContain(
				'この席種が完売した場合にのみ',
			)
		})

		it('offers no listing once admission opened', async () => {
			// @spec components/infrastructure/fan/web/route/tickets "Admission opened"
			vi.setSystemTime(jst(20, 16))
			ticketClient.list.mockResolvedValue([fanTicket(1)])
			saleClient.listByEvent.mockResolvedValue(firstCome({ resaleOpen: false }))
			const sut = await open()
			const group = sut.groups[0]

			expect(sut.offersListing(group.tickets[0])).toBe(false)
			expect(sut.explainsNoResale(group, group.tickets[0])).toBe(false)
		})

		it('offers no listing once resale closed, before admission opens', async () => {
			// @spec components/infrastructure/fan/web/route/tickets "Resale closed"
			// The event starts at 18:30: resale closed at 14:30, admission
			// opens at 15:30.
			vi.setSystemTime(jst(20, 15))
			ticketClient.list.mockResolvedValue([fanTicket(1)])
			saleClient.listByEvent.mockResolvedValue(firstCome({ resaleOpen: false }))
			const sut = await open()
			const group = sut.groups[0]

			expect(sut.offersListing(group.tickets[0])).toBe(false)
			// Closed, not "never sold out": the screen does not say why.
			expect(sut.explainsNoResale(group, group.tickets[0])).toBe(false)
		})

		it('keeps a ticket being sold shown as 出品中 after the deadline', async () => {
			// @spec components/infrastructure/fan/web/route/tickets "Sale being completed"
			vi.setSystemTime(jst(20, 15))
			ticketClient.list.mockResolvedValue([fanTicket(1)])
			saleClient.listByEvent.mockResolvedValue(firstCome({ resaleOpen: false }))
			// A listing being sold is returned Listed, past its close time.
			resaleClient.list.mockResolvedValue([listing(1)])
			const sut = await open()
			const ticket = sut.groups[0].tickets[0]

			expect(sut.shownState(ticket)).toBe('listed')
			expect(ja.tickets.state.listed).toBe('出品中')
			expect(sut.offersListing(ticket)).toBe(false)
		})

		it('shows a withdrawn ticket as 未入場 again', async () => {
			// @spec components/infrastructure/fan/web/route/tickets "Fan withdraws"
			ticketClient.list.mockResolvedValue([fanTicket(1)])
			saleClient.listByEvent.mockResolvedValue(firstCome())
			resaleClient.list.mockResolvedValue([listing(1)])
			resaleClient.withdraw.mockResolvedValue(
				listing(1, { status: 'withdrawn' }),
			)
			const sut = await open()
			const ticket = sut.groups[0].tickets[0]
			expect(sut.shownState(ticket)).toBe('listed')

			await sut.withdraw(ticket)

			expect(resaleClient.withdraw).toHaveBeenCalledWith(
				'listing-1',
				expect.anything(),
			)
			expect(sut.shownState(ticket)).toBe('not-entered')
		})

		it('says the listing can no longer be withdrawn once it is closed', async () => {
			// @spec components/infrastructure/fan/web/route/tickets "Listing already closed"
			ticketClient.list.mockResolvedValue([fanTicket(1)])
			saleClient.listByEvent.mockResolvedValue(firstCome())
			resaleClient.list.mockResolvedValue([listing(1)])
			resaleClient.withdraw.mockRejectedValue(
				new ConnectError('closed', Code.FailedPrecondition),
			)
			const sut = await open()
			const ticket = sut.groups[0].tickets[0]
			resaleClient.list.mockClear()

			await sut.withdraw(ticket)

			expect(sut.resaleMessageFor(ticket)).toBe('tickets.resale.withdrawClosed')
			expect(ja.tickets.resale.withdrawClosed).toContain('取り消せません')
			expect(resaleClient.list).toHaveBeenCalledTimes(1)
		})

		it('shows a resold ticket with its refund and no QR code', async () => {
			// @spec components/infrastructure/fan/web/route/tickets "Resold ticket"
			// @spec components/infrastructure/fan/web/route/tickets "Refund made"
			ticketClient.list.mockResolvedValue([
				fanTicket(1, { status: TicketStatus.VOIDED }),
			])
			saleClient.listByEvent.mockResolvedValue(firstCome())
			resaleClient.list.mockResolvedValue([
				listing(1, {
					status: 'sold',
					sellTime: jst(12, 20),
					refundTime: jst(12, 20, 1),
				}),
			])
			const sut = await open()
			const group = sut.groups[0]
			const ticket = group.tickets[0]

			expect(sut.shownState(ticket)).toBe('resold')
			expect(ja.tickets.state.resold).toBe('リセール済み')
			expect(sut.offersCode(group)).toBe(false)
			expect(sut.offersListing(ticket)).toBe(false)
			expect(sut.yen(sut.listingOf(ticket)?.refundAmount ?? 0)).toBe('4,500')
			expect(sut.day(sut.listingOf(ticket)?.refundTime)).toBe('11/12')
		})

		it('shows the ticket of an expired listing as 未入場 with its QR code', async () => {
			// @spec components/infrastructure/fan/web/route/tickets "Listing expired"
			vi.setSystemTime(jst(20, 16))
			await prepareOnline([fanTicket(1)])
			ticketClient.list.mockResolvedValue([fanTicket(1)])
			saleClient.listByEvent.mockResolvedValue(firstCome({ resaleOpen: false }))
			resaleClient.list.mockResolvedValue([listing(1, { status: 'expired' })])
			const sut = await open()
			const group = sut.groups[0]

			expect(sut.shownState(group.tickets[0])).toBe('not-entered')
			expect(sut.offersCode(group)).toBe(true)
			expect(sut.canShowCode).toBe(true)
		})

		/** The screen rendered with its sheets passed through and the virtual ticket. */
		async function renderWithTicket() {
			const fixture = await createFixture(
				'<tickets-route component.ref="route"></tickets-route>',
				class Host {
					public route!: TicketsRoute
				},
				[
					I18nConfiguration.customize((o) => {
						o.initOptions = {
							lng: 'ja',
							resources: { ja: { translation: ja } },
						}
					}),
					TicketsRoute,
					VirtualTicket,
					AdmissionStamp,
					BottomSheetStub,
					Registration.instance(IAuthService, auth),
					Registration.instance(ITicketRpcClient, ticketClient),
					Registration.instance(IWalletPublicKeyRpcClient, keyClient),
					Registration.instance(IConcertRpcClient, concertClient),
					Registration.instance(IWalletStorage, storage),
					Registration.singleton(ITicketWallet, TicketWallet),
					Registration.instance(IScreenWakeLock, wakeLock),
					Registration.instance(IUserStore, userStore),
					Registration.instance(IResaleListingRpcClient, resaleClient),
					Registration.instance(ITicketSaleRpcClient, saleClient),
					Registration.instance(IOrderRpcClient, orderClient),
					Registration.instance(IShareImage, shareImage),
					Registration.instance(IAnalyticsService, analytics),
				],
			).started
			const sut = fixture.component.route
			sut.loading()
			await vi.waitFor(() => expect(sut.step).toBe('loaded'))
			await tasksSettled()
			const $ = <T extends Element = HTMLElement>(testId: string) =>
				fixture.appHost.querySelector<T>(`[data-testid="${testId}"]`)
			const openFirst = async () => {
				$('tickets-open-virtual')?.click()
				await vi.waitFor(() => expect(sut.isTicketOpen).toBe(true))
				await tasksSettled()
			}
			return { fixture, sut, $, openFirst }
		}

		it('lists and withdraws from the dialog below the ticket, which stays open', async () => {
			// @spec components/infrastructure/fan/web/route/tickets "Resale from the dialog"
			ticketClient.list.mockResolvedValue([fanTicket(1)])
			saleClient.listByEvent.mockResolvedValue(firstCome())
			resaleClient.create.mockResolvedValue(listing(1))
			resaleClient.withdraw.mockResolvedValue(
				listing(1, { status: 'withdrawn' }),
			)
			const { fixture, sut, $, openFirst } = await renderWithTicket()
			const state = () => $('tickets-state')?.textContent?.trim()
			// The list offers no resale: only the dialog does.
			expect(fixture.appHost.textContent).not.toContain(ja.tickets.resale.list)
			expect(state()).toBe('未入場')

			const row = $('tickets-row')
			await openFirst()
			const sheet = $('tickets-virtual')
			const list = $('tickets-virtual-list-for-resale')
			expect(list?.textContent?.trim()).toBe(ja.tickets.resale.list)
			// Below the ticket, outside it.
			const face = sheet?.querySelector('.virtual-ticket')
			expect(face?.contains(list)).toBe(false)
			// The order link is there too.
			// @spec components/infrastructure/fan/web/route/order "The screen's address"
			expect($('tickets-virtual-order')?.getAttribute('href')).toBe(
				'/orders/order-1',
			)

			// The confirmation opens in the same dialog.
			list?.click()
			await tasksSettled()
			expect(sut.isTicketOpen).toBe(true)
			const confirm = $('tickets-resale-confirm')
			expect(sheet?.contains(confirm)).toBe(true)
			// Focus moves to the confirmation, which replaced the ticket.
			expect(document.activeElement).toBe(confirm?.querySelector('h2'))
			expect(confirm?.textContent).toContain('5,000円')
			expect(confirm?.textContent).toContain('500円')
			expect(confirm?.textContent).toContain('4,500円')
			$('tickets-resale-confirm-list')?.click()
			await vi.waitFor(() => expect(sut.isListingOpen).toBe(false))
			await tasksSettled()

			// Listed: the dialog is still open, says until when, offers withdraw.
			expect(resaleClient.create).toHaveBeenCalledWith(
				ticketId(1),
				expect.anything(),
			)
			expect(sut.isTicketOpen).toBe(true)
			expect($('tickets-resale-confirm')).toBeNull()
			expect(state()).toBe('出品中')
			expect($('tickets-virtual-list-for-resale')).toBeNull()
			expect($('tickets-listed-note')?.textContent).toContain(
				'11月20日(金) 14:30',
			)
			// Focus is back on the ticket's resale button, now withdraw.
			await vi.waitFor(() =>
				expect(document.activeElement).toBe($('tickets-virtual-withdraw')),
			)
			// The row the fan opened is the same element, so closing the
			// dialog can give focus back to it.
			expect($('tickets-row')).toBe(row)

			$('tickets-virtual-withdraw')?.click()
			await vi.waitFor(() => expect(state()).toBe('未入場'))
			expect(sut.isTicketOpen).toBe(true)
			await fixture.stop(true)
		})

		it('updates the open dialog when a live read changes the ticket', async () => {
			ticketClient.list.mockResolvedValue([fanTicket(1)])
			saleClient.listByEvent.mockResolvedValue(firstCome())
			const { fixture, sut, $, openFirst } = await renderWithTicket()
			await openFirst()
			expect($('tickets-virtual-list-for-resale')).not.toBeNull()

			// Admitted while the dialog is open: the next read says so.
			ticketClient.list.mockResolvedValue([
				fanTicket(1, { admitted: jst(10, 12) }),
			])
			await sut.refreshStates()
			await tasksSettled()

			expect(sut.openedTicket?.state).toBe('entered')
			expect($('tickets-virtual-list-for-resale')).toBeNull()
			expect($('tickets-virtual-code')).toBeNull()
			await fixture.stop(true)
		})

		it('says in the dialog that official resale opens only when the seat type sells out', async () => {
			// @spec components/infrastructure/fan/web/route/tickets "Event not sold out"
			ticketClient.list.mockResolvedValue([fanTicket(1)])
			saleClient.listByEvent.mockResolvedValue(
				firstCome({ state: 'available', resaleOpen: false }),
			)
			const { fixture, $, openFirst } = await renderWithTicket()
			expect($('tickets-resale-only-sold-out')).toBeNull()

			await openFirst()
			expect($('tickets-resale-only-sold-out')?.textContent?.trim()).toBe(
				ja.tickets.resale.onlyWhenSoldOut,
			)
			expect($('tickets-virtual-list-for-resale')).toBeNull()
			await fixture.stop(true)
		})

		it('shows a resold ticket as リセール済み in the list and its refund in the dialog', async () => {
			// @spec components/infrastructure/fan/web/route/tickets "Resold ticket"
			ticketClient.list.mockResolvedValue([
				fanTicket(1, { status: TicketStatus.VOIDED }),
			])
			saleClient.listByEvent.mockResolvedValue(firstCome())
			resaleClient.list.mockResolvedValue([
				listing(1, {
					status: 'sold',
					sellTime: jst(12, 20),
					refundTime: jst(12, 20, 1),
				}),
			])
			const { fixture, $, openFirst } = await renderWithTicket()
			expect($('tickets-state')?.textContent?.trim()).toBe('リセール済み')
			expect($('tickets-show-code')).toBeNull()
			expect($('tickets-resold')).toBeNull()

			await openFirst()
			expect($('tickets-resold')?.textContent).toContain('4,500円')
			expect($('tickets-resold')?.textContent).toContain('11/12 返金済み')
			expect($('tickets-virtual-code')).toBeNull()
			await fixture.stop(true)
		})

		it('keeps the listings for the offline list', async () => {
			ticketClient.list.mockResolvedValueOnce([fanTicket(1)])
			saleClient.listByEvent.mockResolvedValue(firstCome())
			resaleClient.list.mockResolvedValueOnce([listing(1)])
			const online = await open()
			online.detaching()

			ticketClient.list.mockRejectedValue(offlineError())
			resaleClient.list.mockRejectedValue(offlineError())
			const sut = await open()

			expect(sut.offline).toBe(true)
			expect(sut.shownState(sut.groups[0].tickets[0])).toBe('listed')
			expect(sut.offersListing(sut.groups[0].tickets[0])).toBe(false)
		})
	})

	describe('without a signed-in fan', () => {
		it('@spec stories/roam-app-as-guest "Guest navigates to Tickets after timetable" reads nothing for a guest', async () => {
			auth = createMockAuth({ isAuthenticated: false })
			const sut = build()

			await sut.load()

			expect(sut.step).toBe('empty')
			expect(ticketClient.list).not.toHaveBeenCalled()
			expect(resaleClient.list).not.toHaveBeenCalled()
			expect(keyClient.get).not.toHaveBeenCalled()
		})

		it('@spec components/infrastructure/fan/web/global/app-shell "An offline fan with an expired token"', async () => {
			await prepareOnline([fanTicket(1)])
			auth = createMockAuth({ hasStoredSession: true })
			ticketClient.list.mockRejectedValue(
				new ConnectError('offline', Code.Unavailable),
			)

			const sut = await open()

			expect(sut.step).toBe('loaded')
			expect(sut.offline).toBe(true)
		})
	})

	describe('reads that fail or are superseded', () => {
		/** A promise settled by the test. */
		function deferred<T>() {
			let resolve!: (v: T) => void
			let reject!: (e: unknown) => void
			const promise = new Promise<T>((res, rej) => {
				resolve = res
				reject = rej
			})
			return { promise, resolve, reject }
		}

		it('drops a read that finishes after the screen was left', async () => {
			const list = deferred<Ticket[]>()
			ticketClient.list.mockReturnValueOnce(list.promise)
			const sut = build()
			const loading = sut.load()
			await vi.waitFor(() => expect(ticketClient.list).toHaveBeenCalled())
			sut.detaching()
			list.resolve([fanTicket(1)])
			await loading
			expect(sut.groups).toEqual([])
			expect(sut.step).not.toBe('loaded')
		})

		it('shows the saved list during the read and says it is the earlier one only once the read fails', async () => {
			// @spec components/infrastructure/fan/web/route/tickets "The read fails"
			ticketClient.list.mockResolvedValueOnce([fanTicket(1)])
			const first = await open()
			first.detaching()

			const list = deferred<Ticket[]>()
			ticketClient.list.mockReturnValueOnce(list.promise)
			concertClient.get.mockRejectedValue(offlineError())
			const sut = build()
			const loading = sut.load()
			await vi.waitFor(() => expect(ticketClient.list).toHaveBeenCalledTimes(2))

			// The read is under way: the saved list shows, and nothing says the
			// fan has no connection yet.
			expect(sut.step).toBe('loaded')
			expect(sut.groups[0].tickets.map((t) => t.id)).toEqual([ticketId(1)])
			expect(sut.offline).toBe(false)

			list.reject(offlineError())
			await loading

			expect(sut.offline).toBe(true)
			expect(sut.saveTime).toBeInstanceOf(Date)
			expect(sut.groups[0].tickets.map((t) => t.id)).toEqual([ticketId(1)])
		})

		it('drops a failed read that settles after the screen was left', async () => {
			const list = deferred<Ticket[]>()
			ticketClient.list.mockReturnValueOnce(list.promise)
			const sut = build()
			const loading = sut.load()
			await vi.waitFor(() => expect(ticketClient.list).toHaveBeenCalled())
			sut.detaching()
			list.reject(offlineError())
			await loading
			expect(sut.step).not.toBe('error')
		})

		it('drops the stock reads when the screen is left before they finish', async () => {
			ticketClient.list.mockResolvedValueOnce([fanTicket(1)])
			const sales = deferred<EventTicketSales>()
			saleClient.listByEvent.mockReturnValueOnce(sales.promise)
			const sut = build()
			const loading = sut.load()
			await vi.waitFor(() => expect(saleClient.listByEvent).toHaveBeenCalled())
			sut.detaching()
			sales.resolve(salesWith())
			await loading
			expect(sut.step).not.toBe('loaded')
		})

		it('lets the later load win when two overlap', async () => {
			// The first read is slow and finishes after the second: it must not
			// replace what the second showed.
			const slow = deferred<Ticket[]>()
			ticketClient.list
				.mockReturnValueOnce(slow.promise)
				.mockResolvedValue([fanTicket(1), fanTicket(2)])
			const sut = build()
			const first = sut.load()
			await vi.waitFor(() => expect(ticketClient.list).toHaveBeenCalledTimes(1))
			const second = sut.load()
			await second
			await vi.waitFor(() => expect(sut.device).not.toBe('checking'))
			expect(sut.groups[0].tickets).toHaveLength(2)
			slow.resolve([fanTicket(1)])
			await first
			expect(sut.groups[0].tickets).toHaveLength(2)
			expect(sut.step).toBe('loaded')
		})

		it('shows the list without seat types when the order and sales reads fail', async () => {
			ticketClient.list.mockResolvedValue([fanTicket(1)])
			orderClient.get.mockRejectedValue(new Error('order down'))
			saleClient.listByEvent.mockRejectedValue(new Error('sales down'))
			resaleClient.list.mockRejectedValue(new Error('listings down'))
			const sut = await open()
			expect(sut.step).toBe('loaded')
			expect(sut.groups[0].tickets[0].seatTypeName).toBeUndefined()
			expect(sut.offersListing(sut.groups[0].tickets[0])).toBe(false)
		})

		it('keeps the saved seat type and event when the live reads fail', async () => {
			ticketClient.list.mockResolvedValueOnce([fanTicket(1)])
			saleClient.listByEvent.mockResolvedValue(salesWith())
			const online = await open()
			expect(online.groups[0].tickets[0].seatTypeName).toBe('S席')
			online.detaching()

			ticketClient.list.mockResolvedValue([fanTicket(1)])
			concertClient.get.mockRejectedValue(new Error('concert down'))
			orderClient.get.mockRejectedValue(new Error('order down'))
			saleClient.listByEvent.mockRejectedValue(new Error('sales down'))
			const sut = await open()
			expect(sut.step).toBe('loaded')
			expect(sut.groups[0].event).toBeDefined()
			expect(sut.groups[0].tickets[0].seatTypeName).toBe('S席')
		})

		it('reads one event again and puts it back in its place', async () => {
			ticketClient.list.mockResolvedValue([fanTicket(1)])
			concertClient.get.mockRejectedValueOnce(new TypeError('Failed to fetch'))
			const sut = await open()
			expect(sut.groups[0].event).toBeNull()
			expect(sut.eventCause(sut.groups[0])).toBe('noAnswer')
			expect(sut.canShowCode).toBe(true)

			concertClient.get.mockRejectedValueOnce(
				new ConnectError('internal', Code.Internal),
			)
			await sut.readEventAgain(EVENT)
			expect(sut.eventCause(sut.groups[0])).toBe('service')

			await sut.readEventAgain(EVENT)
			expect(sut.groups[0].event).not.toBeNull()
			expect(sut.eventCause(sut.groups[0])).toBeNull()
			expect(sut.groups[0].tickets).toHaveLength(1)
			expect(ticketClient.list).toHaveBeenCalledTimes(1)
			sut.detaching()

			// The saved list holds the event now.
			ticketClient.list.mockRejectedValue(offlineError())
			const offline = await open()
			expect(offline.groups[0].event).not.toBeNull()
		})

		it('reads the whole list again for a saved event without details', async () => {
			ticketClient.list.mockResolvedValueOnce([fanTicket(1)])
			concertClient.get.mockRejectedValueOnce(new TypeError('Failed to fetch'))
			const first = await open()
			first.detaching()

			ticketClient.list.mockRejectedValueOnce(new TypeError('Failed to fetch'))
			const sut = await open()
			await vi.waitFor(() => expect(sut.offline).toBe(true))
			expect(sut.eventCause(sut.groups[0])).toBe('noAnswer')

			// Trying again reads the list, as it is what failed.
			const reads = ticketClient.list.mock.calls.length
			const answer = Promise.withResolvers<Ticket[]>()
			ticketClient.list.mockReturnValue(answer.promise)
			// Two cards that ask at once share the read, and wait for its end.
			const ended: string[] = []
			const both = [EVENT, LATER_EVENT].map((id) =>
				sut.readEventAgain(id).then(() => ended.push(id)),
			)
			await vi.waitFor(() =>
				expect(ticketClient.list.mock.calls.length).toBeGreaterThan(reads),
			)
			expect(ended).toEqual([])
			answer.reject(new ConnectError('internal', Code.Internal))
			await Promise.all(both)
			expect(ticketClient.list).toHaveBeenCalledTimes(reads + 1)
			expect(sut.eventCause(sut.groups[0])).toBe('service')

			// A poll of the open code that succeeds reads no event.
			ticketClient.list.mockResolvedValue([fanTicket(1)])
			sut.openCode(sut.groups[0])
			await vi.waitFor(() => expect(sut.isCodeOpen).toBe(true))
			await vi.advanceTimersByTimeAsync(ADMISSION_POLL_MS)
			sut.closeCode()
			expect(sut.offline).toBe(false)
			expect(sut.eventCause(sut.groups[0])).toBe('service')

			await sut.readEventAgain(EVENT)
			expect(sut.offline).toBe(false)
			expect(sut.groups[0].event).not.toBeNull()
		})

		it('shows the error when nothing was saved and the read fails', async () => {
			ticketClient.list.mockRejectedValue(offlineError())
			const sut = build()
			sut.loading()
			await vi.waitFor(() => expect(sut.step).toBe('error'))
		})
	})

	describe('guards on actions with nothing to act on', () => {
		it('reports a device notice for each state that needs one, and none while loading', async () => {
			ticketClient.list.mockResolvedValue([fanTicket(1)])
			const sut = await open()
			expect(sut.hasDeviceNotice).toBe(false)
			sut.offline = true
			expect(sut.hasDeviceNotice).toBe(true)
			sut.offline = false
			for (const device of [
				'needs-connection',
				'failed',
				'other-device',
			] as const) {
				sut.device = device
				expect(sut.hasDeviceNotice).toBe(true)
			}
			sut.device = 'ready'
			sut.movedToThisDevice = true
			expect(sut.hasDeviceNotice).toBe(true)
			sut.movedToThisDevice = false
			sut.step = 'loading'
			sut.offline = true
			expect(sut.hasDeviceNotice).toBe(false)
		})

		it('does not offer a move on the entry device, and cancel closes the question', async () => {
			ticketClient.list.mockResolvedValue([fanTicket(1)])
			const sut = await open()
			sut.askToUseThisDevice()
			expect(sut.confirmingMove).toBe(false)
			sut.confirmingMove = true
			sut.cancelMove()
			expect(sut.confirmingMove).toBe(false)
		})

		it('ignores virtual-ticket actions while no ticket is open', async () => {
			ticketClient.list.mockResolvedValue([fanTicket(1)])
			const sut = await open()
			expect(sut.isTicketOpen).toBe(false)
			sut.onPresetChosen(
				new CustomEvent('x', { detail: { preset: 'classic' as never } }),
			)
			sut.onStampPressed()
			sut.openCodeFromTicket()
			await sut.shareTicket()
			expect(shareImage.share).not.toHaveBeenCalled()
			expect(sut.isTicketOpen).toBe(false)
		})

		it('opens a ticket from its row by id, and nothing for an id it does not hold', async () => {
			ticketClient.list.mockResolvedValue([fanTicket(1)])
			const sut = await open()
			const group = sut.groups[0]
			sut.openTicketById(group, ticketId(9))
			await tasksSettled()
			expect(sut.isTicketOpen).toBe(false)

			sut.openTicketById(group, ticketId(1))
			await vi.waitFor(() => expect(sut.isTicketOpen).toBe(true))
			sut.closeTicket()
			expect(sut.isTicketOpen).toBe(false)
		})

		it('keeps the list when a state refresh fails', async () => {
			ticketClient.list.mockResolvedValue([fanTicket(1)])
			const sut = await open()
			ticketClient.list.mockRejectedValue(offlineError())
			await sut.refreshStates()
			expect(sut.groups).toHaveLength(1)
			expect(sut.step).toBe('loaded')
		})

		it('refreshes ticket states with no code open', async () => {
			ticketClient.list.mockResolvedValue([fanTicket(1)])
			const sut = await open()
			ticketClient.list.mockResolvedValue([
				fanTicket(1, { admitted: jst(10, 11) }),
			])
			await sut.refreshStates()
			expect(sut.groups[0].tickets[0].state).toBe('entered')
		})
	})
})

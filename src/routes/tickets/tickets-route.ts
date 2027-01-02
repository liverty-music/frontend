import { I18N } from '@aurelia/i18n'
import { Code } from '@connectrpc/connect'
import { computed, ILogger, resolve } from 'aurelia'

import { IScreenWakeLock } from '../../adapter/browser/screen-wake-lock'
import {
	IConcertRpcClient,
	IOrderRpcClient,
	IResaleListingRpcClient,
	ITicketRpcClient,
	ITicketSaleRpcClient,
} from '../../adapter/rpc/clients'
import { rpcErrorCode } from '../../adapter/rpc/rpc-error'
import {
	loadTicketPreset,
	saveTicketPreset,
} from '../../adapter/storage/ticket-preset-storage'
import {
	type ConfettiPiece,
	makeConfetti,
} from '../../components/celebration-overlay/celebration-overlay'
import {
	RESALE_FEE_PERCENT,
	type ResaleListing,
} from '../../entities/resale-listing'
import { type ActionFailure, actionFailure } from '../../failure/action-failure'
import { type FailureCause, failureCause } from '../../failure/failure-cause'
import { IFailureSnack } from '../../failure/failure-snack'
import {
	Events,
	IAnalyticsService,
} from '../../lib/analytics/analytics-service'
import { formatYenAmount } from '../../lib/format-currency'
import {
	displayLanguage,
	formatPastMoment,
} from '../../lib/time-format/time-format'
import { IAnimationPreference } from '../../services/animation-preference'
import { IAuthService } from '../../services/auth-service'
import {
	type DeviceCheck,
	type DeviceReadiness,
	ITicketWallet,
	type WalletSession,
} from '../../services/ticket-wallet'
import { IUserStore } from '../../services/user-store'
import {
	type ConcertPageConcert,
	eventFromConcert,
	performerNames,
	resaleDeadlineLabel,
	resaleDeadlineOf,
} from '../concert/concert-page'
import { AdmissionCodeSession } from './admission-code-session'
import type { TicketRow } from './ticket-event/ticket-event'
import {
	enterableTickets,
	groupByEvent,
	isEventDay,
	listingOf,
	nearestFirst,
	type Nearness,
	nearnessOf,
	presentedTickets,
	restoreSnapshot,
	shownState,
	type ShownTicketState,
	type StockResale,
	type TicketView,
	ticketViewOf,
	type WalletEventGroup,
	type WalletPersonalDetails,
	type WalletSnapshot,
} from './ticket-view'
import { IShareImage, shareImageScale } from './virtual-ticket/share-image'
import type { TicketPreset } from './virtual-ticket/ticket-presets'
import type { VirtualTicket } from './virtual-ticket/virtual-ticket'

/**
 * Discrete UI phases of the tickets screen.
 *   - `loading` — nothing to show yet (no saved list, first read in flight).
 *   - `empty`   — the fan holds no tickets.
 *   - `error`   — the read failed and no saved list exists.
 *   - `loaded`  — `groups` drives the render (live or saved).
 */
export type TicketsViewStep = 'loading' | 'empty' | 'error' | 'loaded'

/**
 * How this device stands for showing entry QR codes (see DeviceReadiness),
 * plus `checking` while the entry device is being checked.
 */
export type DeviceState = 'checking' | DeviceReadiness

/** While a code is shown and online, look for admissions this often. */
export const ADMISSION_POLL_MS = 5000

/**
 * The fan's tickets screen (`/tickets`): tickets grouped by event, each event
 * with its artist, title, date, times and venue, and one row per ticket with
 * its seat type and state (`ticket-event`), and the entry QR code the device
 * makes for the tickets entering together.
 *
 * - The last loaded list is saved on the device and shown at once on the next
 *   visit, so it stays viewable without a connection.
 * - On an online visit the screen checks whether this is the fan's entry
 *   device; it becomes one without asking only when the fan has none, and
 *   otherwise only when the fan confirms "use this device" (key pair created
 *   when missing,
 *   public key registered); offline, the code is offered only on a device
 *   that was the entry device at the last online check.
 * - The code presents every not-yet-entered ticket of the event (up to 10)
 *   with no way to leave one out: the fan and their companions enter
 *   together.
 * - The code is signed on the device every 15 seconds, with or without a
 *   connection, while the display is kept awake.
 * - Tapping a ticket's row opens its virtual ticket: the covered-ticket face
 *   (the eligible person's name and phone number on its back) as a
 *   collectible, with an admission stamp once it is 入場済み (pressed with an
 *   animation the first time the device shows it), and an image of it to
 *   share without the fan's personal details. The ticket's actions (the QR
 *   code, official resale, its order) are below it in the same dialog.
 */
export class TicketsRoute {
	private readonly logger = resolve(ILogger).scopeTo('TicketsRoute')
	private readonly auth = resolve(IAuthService)
	public readonly i18n = resolve(I18N)
	private readonly ticketClient = resolve(ITicketRpcClient)
	private readonly concertClient = resolve(IConcertRpcClient)
	private readonly wallet = resolve(ITicketWallet)
	private walletSession: WalletSession = null
	private readonly wakeLock = resolve(IScreenWakeLock)
	private readonly userStore = resolve(IUserStore)
	private readonly resaleClient = resolve(IResaleListingRpcClient)
	private readonly saleClient = resolve(ITicketSaleRpcClient)
	private readonly orderClient = resolve(IOrderRpcClient)
	private readonly shareImage = resolve(IShareImage)
	private readonly failureSnack = resolve(IFailureSnack)
	private readonly analytics = resolve(IAnalyticsService)
	public readonly animation = resolve(IAnimationPreference)

	/** The confetti of the day of the event, burst over the screen. */
	public confetti: ConfettiPiece[] = []
	/** Whether this visit has had its one burst. */
	private cheered = false

	// ── List state ───────────────────────────────────────────────────────────
	public step: TicketsViewStep = 'loading'
	/** Why the last read failed, for the page error. */
	public cause: FailureCause = 'service'
	public groups: WalletEventGroup[] = []
	/** Why the details of an event could not be read, by the event's id. */
	public eventCauses: ReadonlyMap<string, FailureCause> = new Map()
	/** True when the last read failed and the list shown is the saved one. */
	public offline = false
	/** When the saved list was loaded, when `offline`. */
	public saveTime: Date | null = null
	/** The personal details saved with the list last shown from the device. */
	private savedPersonalDetails: WalletPersonalDetails | null = null

	// ── Official resale (公式リセール) ────────────────────────────────────────
	/** The fan's listings, newest first (saved with the list for offline use). */
	public listings: ResaleListing[] = []
	/** Each TicketStock's resale, keyed by stock id, read online; absent offline. */
	public resaleByStock = new Map<string, StockResale>()
	/** The ticket whose listing is being confirmed. */
	public listingTicket: TicketView | null = null
	public listingGroup: WalletEventGroup | null = null
	/** A listing call is in flight. */
	public resaleBusy = false
	/** What the last listing call said, keyed to its ticket. */
	public resaleMessage: { ticketId: string; key: string } | null = null

	// ── Device state ─────────────────────────────────────────────────────────
	public device: DeviceState = 'checking'
	/** Why this device could not be checked or registered, while `failed`. */
	public deviceCause: FailureCause = 'service'
	/** Registering on this visit moved the fan's key here from another device. */
	public movedToThisDevice = false
	/** The fan asked to use this device and is being asked to confirm. */
	public confirmingMove = false
	/** Registering this device is in flight. */
	public moving = false
	/** Using this device failed: what and why. The buttons stay, to try again. */
	public moveFailure: ActionFailure | null = null

	// ── Admission code state ─────────────────────────────────────────────────
	public codeGroup: WalletEventGroup | null = null
	/** The tickets the code presents: every enterable one, up to 10. */
	public presented: TicketView[] = []
	public readonly session = new AdmissionCodeSession((ticketIds, signTime) =>
		this.signFor(ticketIds, signTime),
	)

	// ── Virtual ticket ───────────────────────────────────────────────────────
	/**
	 * The ticket whose virtual ticket is open, and its event, as they were
	 * when it was tapped. `openedTicket` and `ticketGroup` read them from the
	 * current list, so a live read or a poll that lands while the dialog is
	 * open updates what it offers.
	 */
	private opened: { group: WalletEventGroup; ticket: TicketView } | null = null
	/** Press the open ticket's stamp with its animation (first showing on this device). */
	public pressStamp = false
	/** The open ticket's design, as the fan chose it on this device. */
	public ticketPreset: TicketPreset = 'default'
	/** Bound via `ref`: the virtual ticket's dialog content, while open. */
	public ticketSheet?: HTMLElement
	/** Bound via `component.ref`: the open virtual ticket. */
	public virtualTicket?: VirtualTicket
	/** The share image is being made. */
	public sharing = false
	/** The image could not be shared: what and why. */
	public shareFailure: ActionFailure | null = null

	private abortController: AbortController | null = null
	/** The list being read again for a card of a saved list. */
	private reloading: Promise<void> | null = null
	private pollTimer: ReturnType<typeof setInterval> | null = null

	public loading(): void {
		// Never hold the view swap on data: start the read and return.
		void this.load()
	}

	public detaching(): void {
		this.abortController?.abort()
		this.closeCode()
		this.closeTicket()
	}

	/**
	 * Show the saved list at once, with what the last check said of this device,
	 * then read the live list and check the entry device. Their results are
	 * shown together, so nothing is inserted above the list after it. A live
	 * read saves the list; a failed one keeps the saved list and says that there
	 * is no connection, which a read still under way does not.
	 */
	public async load(): Promise<void> {
		this.abortController?.abort()
		const controller = new AbortController()
		this.abortController = controller
		const { signal } = controller

		// A guest has no tickets to read: show the invitation. A stored session
		// counts, so that an offline start keeps the saved list.
		if (!(await this.auth.hasStoredSession())) {
			if (!signal.aborted) this.step = 'empty'
			return
		}
		if (signal.aborted) return

		// What this load brings belongs to the session stored now.
		this.walletSession = this.wallet.currentSession()

		const stored = await this.wallet.loadSnapshot<WalletSnapshot>()
		const saved = stored ? restoreSnapshot(stored) : undefined
		if (signal.aborted) return
		if (saved && this.step !== 'loaded') {
			const { readiness } = await this.wallet.checkDevice(false)
			if (signal.aborted) return
			// Never checked is not yet a lack of connection: the check follows.
			if (readiness !== 'needs-connection') this.device = readiness
			this.showSnapshot(saved)
		}

		let live: WalletEventGroup[]
		let check: DeviceCheck
		const causes = new Map<string, FailureCause>()
		try {
			const [tickets] = await Promise.all([
				this.ticketClient.list(signal),
				this.readListings(signal),
			])
			// The check can register this device, so it waits for a read that shows
			// there is a connection.
			;[live, check] = await Promise.all([
				this.readEvents(tickets.map(ticketViewOf), saved, causes, signal).then(
					(groups) => this.readStocks(groups, saved, signal),
				),
				this.wallet.checkDevice(true, signal),
			])
		} catch (err) {
			if (signal.aborted) return
			this.logger.warn('Tickets read failed', { error: err })
			this.cause = failureCause(err)
			if (saved) {
				// Its events without details are missing for the same reason.
				this.eventCauses = new Map(
					saved.groups
						.filter((g) => !g.event)
						.map((g) => [g.eventId, failureCause(err)]),
				)
				this.showSnapshot(saved)
				this.offline = true
				this.cheerOnTheDay()
			} else {
				this.step = 'error'
			}
			const check = await this.wallet.checkDevice(false)
			if (signal.aborted) return
			this.device = check.readiness
			return
		}
		if (signal.aborted) return
		this.groups = live
		this.eventCauses = causes
		this.showDevice(check)
		this.offline = false
		this.saveTime = null
		this.savedPersonalDetails = saved?.personalDetails ?? null
		this.step = live.length === 0 ? 'empty' : 'loaded'
		this.saveSnapshot()
		this.cheerOnTheDay()
	}

	/**
	 * The tickets by event, with event details (falling back to saved ones).
	 * `causes` receives why the details of an event are missing.
	 */
	private async readEvents(
		tickets: TicketView[],
		saved: WalletSnapshot | undefined,
		causes: Map<string, FailureCause>,
		signal: AbortSignal,
	): Promise<WalletEventGroup[]> {
		const savedEvents = new Map(
			(saved?.groups ?? []).flatMap((g) =>
				g.event ? [[g.eventId, g.event] as const] : [],
			),
		)
		const eventIds = [...new Set(tickets.map((t) => t.eventId))]
		const events = new Map<string, ConcertPageConcert>()
		await Promise.all(
			eventIds.map(async (id) => {
				const read = await this.readEvent(id, signal)
				const event = read.event ?? savedEvents.get(id)
				if (event) events.set(id, event)
				else causes.set(id, read.cause)
			}),
		)
		return groupByEvent(tickets, events)
	}

	/** The event's details, or null with the cause. Never throws. */
	private async readEvent(
		id: string,
		signal?: AbortSignal,
	): Promise<{ event: ConcertPageConcert | null; cause: FailureCause }> {
		try {
			const event = eventFromConcert(await this.concertClient.get(id, signal))
			if (!event) this.logger.warn('Event without a date', { eventId: id })
			return { event: event ?? null, cause: 'service' }
		} catch (err) {
			if (!signal?.aborted) {
				this.logger.warn('Event read failed', { eventId: id, error: err })
			}
			return { event: null, cause: failureCause(err) }
		}
	}

	/** Why the event's details are missing, or null when they are not. */
	@computed
	public eventCause(group: WalletEventGroup): FailureCause | null {
		if (group.event) return null
		return this.eventCauses.get(group.eventId) ?? null
	}

	/** Read one event's details again, or the whole list when it is a saved one. */
	public async readEventAgain(eventId: string): Promise<void> {
		if (this.offline) {
			// Every card without details may ask at once: one read serves them all.
			this.reloading ??= this.load().finally(() => {
				this.reloading = null
			})
			return this.reloading
		}
		const signal = this.abortController?.signal
		const { event, cause } = await this.readEvent(eventId, signal)
		if (signal?.aborted) return
		if (!event) {
			this.eventCauses = new Map(this.eventCauses).set(eventId, cause)
			return
		}
		this.groups = nearestFirst(
			this.groups.map((g) => (g.eventId === eventId ? { ...g, event } : g)),
		)
		this.saveSnapshot()
		this.cheerOnTheDay()
	}

	/** The fan's listings; on a failed read the last ones are kept. */
	private async readListings(signal: AbortSignal): Promise<void> {
		try {
			this.listings = await this.resaleClient.list(signal)
		} catch (err) {
			if (!signal.aborted) {
				this.logger.warn('Resale listings read failed', { error: err })
			}
		}
	}

	/**
	 * Each ticket's TicketStock and seat type, from its Order (OrderService.Get)
	 * and its event's stocks (TicketSaleService.ListByEvent), and each stock's
	 * resale: whether it is open and the price a listing would have. A ticket
	 * whose stock cannot be read keeps the seat type saved for it, if any, and
	 * offers no listing.
	 */
	private async readStocks(
		groups: readonly WalletEventGroup[],
		saved: WalletSnapshot | undefined,
		signal: AbortSignal,
	): Promise<WalletEventGroup[]> {
		const savedTickets = new Map(
			(saved?.groups ?? []).flatMap((g) => g.tickets.map((t) => [t.id, t])),
		)
		const resale = new Map<string, StockResale>()
		const orderIds = [
			...new Set(groups.flatMap((g) => g.tickets.map((t) => t.orderId))),
		].filter((id) => id)
		const stockByOrder = new Map<string, string>()
		const seatTypeByStock = new Map<string, string>()
		await Promise.all([
			...orderIds.map(async (id) => {
				try {
					const order = await this.orderClient.get(id, signal)
					const stockId = order.ticketStockId
					if (stockId) stockByOrder.set(id, stockId)
				} catch (err) {
					if (!signal.aborted) {
						this.logger.warn('Order read failed', { orderId: id, error: err })
					}
				}
			}),
			...groups.map(async (g) => {
				try {
					const { stocks } = await this.saleClient.listByEvent(
						g.eventId,
						signal,
					)
					for (const stock of stocks) {
						seatTypeByStock.set(stock.id, stock.seatTypeName)
						resale.set(stock.id, {
							open: stock.resaleOpen,
							price: stock.price,
						})
					}
				} catch (err) {
					if (!signal.aborted) {
						this.logger.warn('Sales read failed', {
							eventId: g.eventId,
							error: err,
						})
					}
				}
			}),
		])
		this.resaleByStock = resale
		return groups.map((g) => ({
			...g,
			tickets: g.tickets.map((t) => {
				const stockId = stockByOrder.get(t.orderId)
				const seatTypeName = stockId ? seatTypeByStock.get(stockId) : undefined
				const before = savedTickets.get(t.id)
				return {
					...t,
					ticketStockId: stockId ?? before?.ticketStockId,
					seatTypeName: seatTypeName ?? before?.seatTypeName,
				}
			}),
		}))
	}

	private showSnapshot(saved: WalletSnapshot): void {
		this.groups = [...saved.groups]
		this.listings = [...(saved.listings ?? [])]
		this.saveTime = saved.saveTime
		this.savedPersonalDetails = saved?.personalDetails ?? null
		this.step = saved.groups.length === 0 ? 'empty' : 'loaded'
	}

	/**
	 * The eligible person on every ticket face: the fan's full name and phone
	 * number as their User records them now, or, before the User is read
	 * (offline), as they were saved with the list.
	 */
	public get personalDetails(): WalletPersonalDetails | null {
		const user = this.userStore.current
		if (!user) return this.savedPersonalDetails
		return {
			fullName: user.fullName ?? '',
			phoneNumber: user.phoneNumber ?? '',
		}
	}

	private saveSnapshot(): void {
		const personalDetails = this.personalDetails
		void this.wallet.saveSnapshot<WalletSnapshot>(
			{
				saveTime: new Date(),
				groups: this.groups,
				listings: this.listings,
				...(personalDetails ? { personalDetails } : {}),
			},
			this.walletSession,
		)
	}

	// ── Entry device ─────────────────────────────────────────────────────────

	private showDevice(check: DeviceCheck): void {
		this.device = check.readiness
		this.movedToThisDevice = check.replacedOtherKey
		if (check.error !== undefined) this.deviceCause = failureCause(check.error)
	}

	/** Check this device again, after the check failed. */
	public async checkDeviceAgain(): Promise<void> {
		const signal = this.abortController?.signal
		const check = await this.wallet.checkDevice(true, signal)
		if (!signal?.aborted) this.showDevice(check)
	}

	/**
	 * Whether to offer moving the entry QR code here: only on a device that is
	 * not the entry device, and only with a connection.
	 */
	public get canOfferMove(): boolean {
		return this.device === 'other-device' && !this.offline
	}

	/**
	 * Whether any notice about this device or the saved list is shown (see
	 * `ticket-device-notices`). Without one the notices take no place in the
	 * page's rhythm.
	 */
	public get hasDeviceNotice(): boolean {
		if (this.movedToThisDevice) return true
		if (this.step !== 'loaded') return false
		return (
			this.offline ||
			this.device === 'needs-connection' ||
			this.device === 'failed' ||
			this.device === 'other-device'
		)
	}

	/** Offer to move the entry QR code to this device (asks first). */
	public askToUseThisDevice(): void {
		if (!this.canOfferMove) return
		this.moveFailure = null
		this.confirmingMove = true
	}

	public cancelMove(): void {
		this.confirmingMove = false
	}

	/**
	 * The fan confirmed: register this device's key, replacing the other
	 * device's, so codes from the other device stop working.
	 */
	public async confirmUseThisDevice(): Promise<void> {
		if (this.moving) return
		this.moving = true
		try {
			const result = await this.wallet.useThisDevice(
				this.abortController?.signal,
			)
			this.showDevice(result)
			if (result.error === undefined) {
				this.moveFailure = null
				this.confirmingMove = false
			} else {
				this.moveFailure = actionFailure(
					'tickets.device.moveFailed',
					result.error,
				)
			}
		} finally {
			this.moving = false
		}
	}

	// ── Admission code ───────────────────────────────────────────────────────

	/** Whether a group offers the admission code (it has a not-yet-entered ticket). */
	public offersCode(group: WalletEventGroup): boolean {
		return enterableTickets(group).length > 0
	}

	public get canShowCode(): boolean {
		return this.device === 'ready'
	}

	public get headCount(): number {
		return this.presented.length
	}

	/** The number of each ticket the open code presents, in order. */
	public get presentedNumbers(): number[] {
		const group = this.codeGroup
		return group ? this.presented.map((t) => this.ticketNumber(group, t)) : []
	}

	/** The performing artists of the event whose code is open, or ''. */
	public get codeArtist(): string {
		const event = this.codeGroup?.event
		return event ? performerNames(event) : ''
	}

	/**
	 * The QR encoder, loaded when the first code opens: the `qr` package is
	 * about 6 kB of start-up JavaScript that a guest, or a fan with no ticket to
	 * enter with, never uses.
	 */
	private qrDataUrl: ((text: string) => string) | null = null

	/** The QR image of the current code, or empty while none may be shown or the encoder loads. */
	public get codeImage(): string {
		const text = this.session.text
		return text && this.qrDataUrl ? this.qrDataUrl(text) : ''
	}

	private loadQrEncoder(): void {
		if (this.qrDataUrl) return
		import('../../../shared/lib/admission-code/qr-svg')
			.then((m) => {
				this.qrDataUrl = m.admissionQrDataUrl
			})
			.catch((err) =>
				this.logger.warn('QR encoder load failed', { error: err }),
			)
	}

	public get isCodeOpen(): boolean {
		return this.codeGroup !== null
	}

	/** Open the code for a group, presenting every enterable ticket (up to 10). */
	public openCode(group: WalletEventGroup): void {
		if (!this.canShowCode || !this.offersCode(group)) return
		this.codeGroup = group
		this.presented = presentedTickets(group)
		this.loadQrEncoder()
		void this.session.start(this.presentedIds())
		void this.wakeLock.acquire()
		document.addEventListener('visibilitychange', this.onVisibilityChange)
		this.startPolling()
	}

	private presentedIds(): string[] {
		return this.presented.map((t) => t.id)
	}

	/** Close the code: withdraw it, let the display sleep again. */
	public closeCode(): void {
		if (this.codeGroup === null) return
		this.codeGroup = null
		this.presented = []
		this.session.stop()
		void this.wakeLock.release()
		document.removeEventListener('visibilitychange', this.onVisibilityChange)
		this.stopPolling()
	}

	private readonly onVisibilityChange = (): void => {
		if (document.visibilityState === 'visible') void this.session.check()
	}

	private signFor(
		ticketIds: readonly string[],
		signTime: number,
	): Promise<string> {
		const group = this.codeGroup
		const ticket = group?.tickets.find((t) => ticketIds.includes(t.id))
		if (!group || !ticket) {
			return Promise.reject(new Error('no ticket to present'))
		}
		return this.wallet.signCode({
			userId: ticket.userId,
			eventId: group.eventId,
			ticketIds,
			signTime,
		})
	}

	// ── Admission while the code is shown ────────────────────────────────────

	private startPolling(): void {
		this.stopPolling()
		this.pollTimer = setInterval(
			() => void this.refreshStates(),
			ADMISSION_POLL_MS,
		)
	}

	private stopPolling(): void {
		if (this.pollTimer !== null) {
			clearInterval(this.pollTimer)
			this.pollTimer = null
		}
	}

	/**
	 * Re-read ticket states while the code is shown. Admitted tickets turn
	 * 入場済み and leave the code; without a connection nothing changes.
	 */
	public async refreshStates(): Promise<void> {
		const signal = this.abortController?.signal
		let tickets: TicketView[]
		try {
			tickets = (await this.ticketClient.list(signal)).map(ticketViewOf)
		} catch {
			return
		}
		if (signal?.aborted) return
		const byId = new Map(tickets.map((t) => [t.id, t]))
		// The state and admit time are read again; the stock and seat type,
		// read once from the Order and the event's sales, are kept.
		this.groups = this.groups.map((g) => ({
			...g,
			tickets: g.tickets.map((t) => {
				const fresh = byId.get(t.id)
				return fresh ? { ...t, ...fresh } : t
			}),
		}))
		this.offline = false
		this.saveTime = null
		this.saveSnapshot()

		if (this.codeGroup) {
			const eventId = this.codeGroup.eventId
			const group =
				this.groups.find((g) => g.eventId === eventId) ?? this.codeGroup
			this.codeGroup = group
			const shown = this.presentedIds()
			this.presented = presentedTickets(group)
			const admitted = group.tickets.filter(
				(t) => shown.includes(t.id) && t.state === 'entered',
			)
			// Every ticket the code presented is admitted: the code has done its
			// job, so it closes and the first of them opens with its stamp.
			if (this.presented.length === 0 && admitted.length === shown.length) {
				this.closeCode()
				if (admitted.length > 0) await this.openTicket(group, admitted[0])
				return
			}
			// Admitted tickets leave the code: remake it for the rest at once.
			if (this.presentedIds().join() !== shown.join()) {
				void this.session.setTickets(this.presentedIds())
			}
		}
	}

	// ── Virtual ticket ───────────────────────────────────────────────────────

	public get isTicketOpen(): boolean {
		return this.opened !== null
	}

	/** The open ticket's event, as the list now has it. */
	public get ticketGroup(): WalletEventGroup | null {
		const opened = this.opened
		if (!opened) return null
		return (
			this.groups.find((g) => g.eventId === opened.group.eventId) ??
			opened.group
		)
	}

	/** The open ticket, as the list now has it. */
	public get openedTicket(): TicketView | null {
		const opened = this.opened
		if (!opened) return null
		return (
			this.ticketGroup?.tickets.find((t) => t.id === opened.ticket.id) ??
			opened.ticket
		)
	}

	/** A tap on a ticket's row opens its virtual ticket. */
	public openTicketById(group: WalletEventGroup, ticketId: string): void {
		const ticket = group.tickets.find((t) => t.id === ticketId)
		if (ticket) void this.openTicket(group, ticket)
	}

	/**
	 * Open the ticket's virtual ticket. An entered ticket whose stamp this
	 * device has not played yet gets it pressed with the animation.
	 */
	public async openTicket(
		group: WalletEventGroup,
		ticket: TicketView,
	): Promise<void> {
		const stamped = await this.wallet.stampedIds()
		this.shareFailure = null
		this.pressStamp = ticket.state === 'entered' && !stamped.has(ticket.id)
		this.ticketPreset = loadTicketPreset(ticket.id)
		this.opened = { group, ticket }
	}

	/** Keep the design the fan chose for the open ticket on this device. */
	public onPresetChosen(event: CustomEvent<{ preset: TicketPreset }>): void {
		const ticket = this.openedTicket
		if (ticket) saveTicketPreset(ticket.id, event.detail.preset)
	}

	/**
	 * The open ticket's Listed or Sold listing. A getter, so that the template
	 * can pass its amounts to `yen`: rc.2 fails (AUR0209) when a `@computed`
	 * method call is an argument of another one.
	 */
	public get openedListing(): ResaleListing | null {
		const ticket = this.openedTicket
		return ticket ? listingOf(ticket, this.listings) : null
	}

	public closeTicket(): void {
		this.cancelListing()
		this.opened = null
		this.pressStamp = false
	}

	/** The stamp was pressed to its end: this device has now played it. */
	public onStampPressed(): void {
		const ticket = this.openedTicket
		if (!ticket) return
		void this.wallet.markStamped(ticket.id, this.walletSession)
	}

	/** Open the code from a virtual ticket (the ticket closes for it). */
	public openCodeFromTicket(): void {
		const group = this.ticketGroup
		if (!group) return
		this.closeTicket()
		this.openCode(group)
	}

	/**
	 * Share an image of the open ticket's front, which holds no personal
	 * details: to the share sheet, or downloaded where the browser cannot
	 * share files.
	 */
	public async shareTicket(): Promise<void> {
		const ticket = this.virtualTicket
		const face = ticket?.face
		const eventId = this.ticketGroup?.eventId
		if (!ticket || !face || !eventId || this.sharing) return
		const opened = this.opened
		this.sharing = true
		this.shareFailure = null
		try {
			const outcome = await this.shareImage.share(
				face,
				await ticket.shareArt(shareImageScale()),
			)
			this.analytics.capture(Events.TicketImageShared, {
				event_id: eventId,
				outcome: outcome === 'shared' ? 'completed' : outcome,
			})
		} catch (err) {
			this.logger.warn('Sharing the ticket image failed', { error: err })
			this.shareFailure = this.failureSnack.beside(
				this.opened === opened,
				actionFailure('sharePreview.shareFailed', err),
			)
		} finally {
			this.sharing = false
		}
	}

	// ── Official resale (公式リセール) ────────────────────────────────────────

	// These read component state (listings, resaleByStock, offline) and are
	// called from template bindings: `@computed` makes such a binding track what
	// the method reads, so the view re-renders when a listing is created or
	// withdrawn. Without it, Aurelia re-evaluates a method call only when its
	// arguments change.

	/** The ticket's state as shown, with its listing taken into account. */
	@computed
	public shownState(ticket: TicketView): ShownTicketState {
		return shownState(ticket, this.listings)
	}

	/** The ticket's Listed or Sold listing, if any. */
	@computed
	public listingOf(ticket: TicketView): ResaleListing | null {
		return listingOf(ticket, this.listings)
	}

	/** Whether the ticket can be listed: 未入場, online, and its stock's resale open. */
	@computed
	public offersListing(ticket: TicketView): boolean {
		return (
			!this.offline &&
			shownState(ticket, this.listings) === 'not-entered' &&
			ticket.ticketStockId !== undefined &&
			this.resaleByStock.get(ticket.ticketStockId)?.open === true
		)
	}

	/**
	 * Whether to say, below the ticket, that official resale opens only when
	 * its seat type sells out for the event: online, before the resale
	 * deadline, for a 未入場 ticket whose stock is read and not open for resale.
	 */
	@computed
	public explainsNoResale(
		group: WalletEventGroup,
		ticket: TicketView,
	): boolean {
		const deadline = group.event ? resaleDeadlineOf(group.event) : undefined
		if (this.offline || !deadline || Date.now() >= deadline.getTime()) {
			return false
		}
		if (shownState(ticket, this.listings) !== 'not-entered') return false
		const resale = ticket.ticketStockId
			? this.resaleByStock.get(ticket.ticketStockId)
			: undefined
		return resale !== undefined && !resale.open
	}

	/** The price a listing of the ticket would have: its seat type's, in yen. */
	public listingPrice(ticket: TicketView | null): number {
		const stockId = ticket?.ticketStockId
		return stockId ? (this.resaleByStock.get(stockId)?.price ?? 0) : 0
	}

	/** The resale fee of a price: 10%, rounded down to the yen. */
	public listingFee(price: number): number {
		return Math.floor((price * RESALE_FEE_PERCENT) / 100)
	}

	/** When listing closes for the group's event: the resale deadline. */
	public listingDeadlineLabel(group: WalletEventGroup | null): string {
		return group?.event
			? resaleDeadlineLabel(group.event, this.userStore.currentLanguage)
			: ''
	}

	/** Open the confirmation before listing one ticket. */
	public askToList(group: WalletEventGroup, ticket: TicketView): void {
		if (!this.offersListing(ticket)) return
		this.resaleMessage = null
		this.listingGroup = group
		this.listingTicket = ticket
	}

	public cancelListing(): void {
		this.listingGroup = null
		this.listingTicket = null
	}

	/**
	 * Close the confirmation and give focus back to the ticket's resale
	 * button (withdraw once listed), which the confirmation replaced. The
	 * ticket's block is shown again at once (`hidden.bind`, a plain attribute
	 * write); focus waits a microtask for the button's own `if` to render.
	 */
	public closeListing(): void {
		this.cancelListing()
		queueMicrotask(() => {
			const sheet = this.ticketSheet
			const target = [
				'tickets-virtual-withdraw',
				'tickets-virtual-list-for-resale',
				'tickets-virtual-share',
			]
				.map((id) => sheet?.querySelector<HTMLElement>(`[data-testid="${id}"]`))
				.find((el) => el)
			target?.focus()
		})
	}

	public get isListingOpen(): boolean {
		return this.listingTicket !== null
	}

	/** The fan confirmed: list that one ticket. */
	public async confirmListing(): Promise<void> {
		const ticket = this.listingTicket
		if (!ticket || this.resaleBusy) return
		this.resaleBusy = true
		try {
			const listing = await this.resaleClient.create(
				ticket.id,
				this.abortController?.signal,
			)
			this.listings = [listing, ...this.listings]
			this.saveSnapshot()
			this.closeListing()
		} catch (err) {
			this.logger.warn('Listing failed', { ticketId: ticket.id, error: err })
			this.resaleMessage = {
				ticketId: ticket.id,
				key:
					rpcErrorCode(err) === Code.FailedPrecondition
						? 'tickets.resale.cannotList'
						: 'tickets.resale.failed',
			}
			this.closeListing()
		} finally {
			this.resaleBusy = false
		}
	}

	/** Take back the ticket's listing. */
	public async withdraw(ticket: TicketView): Promise<void> {
		const listing = this.listingOf(ticket)
		if (listing?.status !== 'listed' || this.resaleBusy) return
		this.resaleBusy = true
		this.resaleMessage = null
		try {
			const withdrawn = await this.resaleClient.withdraw(
				listing.id,
				this.abortController?.signal,
			)
			this.listings = this.listings.map((l) =>
				l.id === withdrawn.id ? withdrawn : l,
			)
			this.saveSnapshot()
		} catch (err) {
			this.logger.warn('Withdraw failed', {
				listingId: listing.id,
				error: err,
			})
			const closed = rpcErrorCode(err) === Code.FailedPrecondition
			this.resaleMessage = {
				ticketId: ticket.id,
				key: closed ? 'tickets.resale.withdrawClosed' : 'tickets.resale.failed',
			}
			// The listing was sold or listing closed: show it as it is now.
			if (closed && this.abortController) {
				await this.readListings(this.abortController.signal)
				this.saveSnapshot()
			}
		} finally {
			this.resaleBusy = false
		}
	}

	/** The message of the last listing call for this ticket, if any. */
	@computed
	public resaleMessageFor(ticket: TicketView): string | null {
		return this.resaleMessage?.ticketId === ticket.id
			? this.resaleMessage.key
			: null
	}

	/** A yen amount with thousands separators, e.g. "4,500". */
	@computed
	public yen(amount: number): string {
		return formatYenAmount(amount, this.userStore.currentLanguage)
	}

	/** A date as month/day in the viewer's time zone, e.g. "11/14". */
	public day(value: Date | undefined): string {
		if (!value) return ''
		return new Intl.DateTimeFormat(this.userStore.currentLanguage, {
			month: 'numeric',
			day: 'numeric',
		}).format(value)
	}

	// ── Labels ───────────────────────────────────────────────────────────────

	/** The ticket's 1-based position within its event. */
	public ticketNumber(group: WalletEventGroup, ticket: TicketView): number {
		return group.tickets.findIndex((t) => t.id === ticket.id) + 1
	}

	@computed
	public stateLabel(ticket: TicketView): string {
		return this.i18n.tr(`tickets.state.${shownState(ticket, this.listings)}`)
	}

	/** Tone of the state label: 未入場 is the ticket the fan can still use. */
	@computed
	public stateTone(ticket: TicketView): 'positive' | 'neutral' {
		return shownState(ticket, this.listings) === 'not-entered'
			? 'positive'
			: 'neutral'
	}

	/** The viewer's language, for the event's date and times. */
	public get language(): string {
		return this.userStore.currentLanguage
	}

	// ── Stage ────────────────────────────────────────────────────────────────

	/** How near an event is, for its card's label. */
	@computed
	public nearness(group: WalletEventGroup): Nearness {
		return nearnessOf(
			group.event,
			group.tickets.map((t) => this.shownState(t)),
		)
	}

	/** The event whose stage moves: the nearest one still to come, or ''. */
	public get stageEventId(): string {
		const next = this.groups.find((g) => {
			const { kind } = this.nearness(g)
			return kind === 'today' || kind === 'days'
		})
		return next?.eventId ?? ''
	}

	/** Burst the confetti (again). */
	public cheer(): void {
		this.confetti = makeConfetti()
	}

	/** One burst when the screen shows the day of the event. */
	private cheerOnTheDay(): void {
		if (this.cheered || !this.animation.enabled) return
		const next = this.groups.find((g) => g.eventId === this.stageEventId)
		if (!next || this.nearness(next).kind !== 'today') return
		this.cheered = true
		this.cheer()
	}

	/** What the fan can do with a ticket now, or '' for one they cannot use. */
	private rowLine(state: ShownTicketState, eventDay: boolean): string {
		if (state === 'entered') return this.i18n.tr('tickets.line.entered')
		if (state !== 'not-entered') return ''
		return this.i18n.tr(eventDay ? 'tickets.line.door' : 'tickets.line.see')
	}

	/**
	 * The rows of an event's tickets: seat type, state and admit time, and
	 * what the row opens for a screen reader (the ticket's position and the
	 * event's title).
	 */
	@computed
	public rows(group: WalletEventGroup): TicketRow[] {
		return group.tickets.map((ticket, i) => ({
			id: ticket.id,
			seatTypeName: ticket.seatTypeName ?? '',
			state: this.shownState(ticket),
			stateLabel: this.stateLabel(ticket),
			tone: this.stateTone(ticket),
			admitted: ticket.state === 'entered' ? this.admitted(ticket) : '',
			line: this.rowLine(this.shownState(ticket), isEventDay(group.event)),
			openLabel: this.i18n.tr('tickets.virtual.open', {
				title: group.event?.title ?? '',
				n: i + 1,
			}),
		}))
	}

	/**
	 * When the ticket was admitted: a moment in the past, in the viewer's time
	 * zone, e.g. "2月21日(日) 03:10".
	 */
	public admitted(ticket: TicketView): string {
		if (!ticket.admitTime) return ''
		return formatPastMoment(
			ticket.admitTime,
			displayLanguage(this.userStore.currentLanguage),
		)
	}

	public saveTimeLabel(): string {
		if (!this.saveTime) return ''
		return new Intl.DateTimeFormat(this.userStore.currentLanguage, {
			month: 'numeric',
			day: 'numeric',
			hour: '2-digit',
			minute: '2-digit',
			hourCycle: 'h23',
		}).format(this.saveTime)
	}
}

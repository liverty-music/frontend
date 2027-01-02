import { I18N } from '@aurelia/i18n'
import type { IRouteViewModel, Params } from '@aurelia/router'
import { Code, ConnectError } from '@connectrpc/connect'
import { IEventAggregator, ILogger, resolve } from 'aurelia'

import { Snack } from '../../../shared/ui/snack-bar/snack'
import { IConcertRpcClient } from '../../adapter/rpc/client/concert-client'
import { IResaleEntryRpcClient } from '../../adapter/rpc/client/resale-entry-client'
import { ITicketSaleRpcClient } from '../../adapter/rpc/client/ticket-sale-client'
import {
	normalizeReferralCode,
	saveReferral,
} from '../../adapter/storage/referral-storage'
import type { ConcertDateTab } from '../../components/concert-date-tabs/concert-date-tabs'
import type { Artist } from '../../entities/artist'
import {
	currentSale,
	type EventTicketSales,
	hasEnded,
	isWindowOpen,
	NO_TICKET_SALES,
	type TicketSale,
	type TicketStock,
} from '../../entities/ticket-sale'
import { type FailureCause, failureCause } from '../../failure/failure-cause'
import { IFailureSnack } from '../../failure/failure-snack'
import {
	Events,
	IAnalyticsService,
} from '../../lib/analytics/analytics-service'
import { formatYenAmount } from '../../lib/format-currency'
import { shareAddress } from '../../lib/share/share-address'
import type { ConcertSharedProps } from '../../services/analytics-events'
import { IAuthService } from '../../services/auth-service'
import { IErrorReporter } from '../../services/error-reporter'
import { reportFollowRefusal } from '../../services/follow-refusal'
import { IFollowStore } from '../../services/follow-store'
import { IHeldSeatTypeService } from '../../services/held-seat-type-service'
import { IPurchasedTicketStore } from '../../services/purchased-ticket-store'
import { IUserStore } from '../../services/user-store'
import { currentLanguage } from '../../util/change-locale'
import {
	buildIcs,
	canonicalEventUrl,
	type ConcertPageConcert,
	type ConcertPerformer,
	type DateNavMode,
	dateNavMode,
	eventFromConcert,
	eventTimesText,
	formatEventDate,
	formatSaleStart,
	formatTabDate,
	googleMapsUrl,
	isEnded,
	prefectureLabel,
} from './concert-page'

/**
 * - `loading`: the event read is in flight.
 * - `ready`: the event is shown.
 * - `not-found`: the event has no page (unknown, discovered, draft, unlisted).
 * - `error`: the read failed for another reason; a retry is offered.
 */
export type ConcertPageState = 'loading' | 'ready' | 'not-found' | 'error'

/** One TicketStock as the ticket section shows it under the shown sale. */
export interface StockRow {
	readonly stock: TicketStock
	/** "3,000": the price with thousands separators. */
	readonly price: string
	/**
	 * False when the fan holds or applied for another seat type of the event:
	 * the row shows no action.
	 */
	readonly offered: boolean
	/** Where the action to buy or to enter leads a signed-in fan. */
	readonly actionUrl: string
	/** Where the official resale action leads a signed-in fan. */
	readonly resaleUrl: string
}

/**
 * The public concert page (`/concerts/:id`): one Event of a first-party Series.
 * Guests and signed-in fans alike open it; it starts loading without waiting
 * for the sign-in state (`data.auth === false`).
 */
export class ConcertRoute implements IRouteViewModel {
	private readonly logger = resolve(ILogger).scopeTo('ConcertRoute')
	private readonly errorReporter = resolve(IErrorReporter)
	private readonly i18n = resolve(I18N)
	private readonly ea = resolve(IEventAggregator)
	private readonly failureSnack = resolve(IFailureSnack)
	private readonly concertClient = resolve(IConcertRpcClient)
	private readonly ticketSaleClient = resolve(ITicketSaleRpcClient)
	private readonly resaleEntryClient = resolve(IResaleEntryRpcClient)
	private readonly authService = resolve(IAuthService)
	private readonly followStore = resolve(IFollowStore)
	private readonly purchasedTickets = resolve(IPurchasedTicketStore)
	private readonly heldSeatTypes = resolve(IHeldSeatTypeService)
	private readonly userStore = resolve(IUserStore)
	private readonly analytics = resolve(IAnalyticsService)

	public state: ConcertPageState = 'loading'
	/** Why the last read failed, for the page error. */
	public cause: FailureCause = 'service'
	public event: ConcertPageConcert | null = null
	/** All Events of the Series in date order; empty until they load. */
	public seriesEvents: ConcertPageConcert[] = []
	/** The event's sales, its TicketStocks and its per-account limit. */
	public tickets: EventTicketSales = NO_TICKET_SALES
	/**
	 * The stock whose seat type the signed-in fan already holds or applied
	 * for at this event, or null.
	 */
	public heldStock: TicketStock | null = null
	/**
	 * True when the signed-in fan has a resale entry for this event that
	 * waits for a draw: the resale action then reads 申し込み済み.
	 */
	public resaleApplied = false
	/** The current time, read when the sales arrive. */
	public now = new Date()
	public followUpdatingId = ''
	/**
	 * False until the fan's follows are loaded. The follow controls stay
	 * disabled until then, so a tap cannot race the load, whose result would
	 * overwrite the tap's optimistic state.
	 */
	public followsLoaded = false

	private eventId = ''
	/** The `ref` value of the address the page was opened with, if any. */
	private referralParam: string | null = null
	/** When the page was opened; the kept code expires 7 days after it. */
	private openedAt = 0
	private abortController: AbortController | null = null

	public loading(params: Params): void {
		this.eventId = params.id ?? ''
		this.referralParam = new URLSearchParams(window.location.search).get('ref')
		this.openedAt = Date.now()
		// Never hold the view swap on data: start the read and return.
		void this.load()
	}

	public detaching(): void {
		this.abortController?.abort()
	}

	/** Read the event, then the Series' dates and the fan's tickets. */
	public async load(): Promise<void> {
		this.abortController?.abort()
		const controller = new AbortController()
		this.abortController = controller
		const { signal } = controller

		// A page error stays while it tries again.
		if (this.state !== 'error') this.state = 'loading'
		this.event = null
		this.seriesEvents = []
		this.tickets = NO_TICKET_SALES
		this.heldStock = null
		this.resaleApplied = false
		this.followsLoaded = false
		try {
			const proto = await this.concertClient.get(this.eventId, signal)
			const event = eventFromConcert(proto)
			if (!event) {
				this.state = 'not-found'
				return
			}
			this.event = event
			this.state = 'ready'
			this.keepReferralCode(event.seriesId)
			this.reportShown(event)
		} catch (err) {
			if (signal.aborted) return
			if (ConnectError.from(err).code === Code.NotFound) {
				this.state = 'not-found'
				return
			}
			this.logger.warn('Event read failed', {
				eventId: this.eventId,
				error: err,
			})
			this.cause = failureCause(err)
			this.state = 'error'
			return
		}

		// None blocks the page: the dates, the sale, the follow state and the
		// purchased line fill in.
		void this.loadSeriesEvents(this.event.seriesId, signal)
		const sale = this.loadSale(signal)
		void this.loadFollowed(signal)
		const purchased = this.loadPurchasedTickets(signal)
		void this.loadHeldSeatType(sale, purchased, signal)
		void this.loadResaleApplied(sale, signal)
	}

	/** The page shows the event: the same usage event as the concert sheet's. */
	private reportShown(event: ConcertPageConcert): void {
		const [first] = event.performers
		this.analytics.capture(Events.ConcertDetailViewed, {
			event_id: event.id,
			...(first && { artist_id: first.id }),
			source: 'concert_page',
		})
	}

	/**
	 * Keep a referral link's code on the device with the event's Series for 7
	 * days, replacing any code kept before (OpenSpec `referral-attribution`,
	 * design D7). The address bar keeps `?ref=`, and nothing on the page
	 * changes; the checkout and the lottery entry read the kept code.
	 */
	private keepReferralCode(seriesId: string): void {
		const code = normalizeReferralCode(this.referralParam)
		if (code === null || !seriesId) return
		saveReferral(code, seriesId, this.openedAt)
	}

	private async loadSeriesEvents(
		seriesId: string,
		signal: AbortSignal,
	): Promise<void> {
		try {
			const protos = await this.concertClient.listBySeries(seriesId, signal)
			if (signal.aborted) return
			this.seriesEvents = protos.flatMap((p) => {
				const e = eventFromConcert(p)
				return e ? [e] : []
			})
		} catch (err) {
			if (signal.aborted) return
			// The other dates are optional; the page stands without them.
			this.logger.warn('Series dates read failed', { seriesId, error: err })
		}
	}

	/** Load the event's sales; the ticket section shows one once they arrive. */
	private async loadSale(signal: AbortSignal): Promise<void> {
		try {
			const tickets = await this.ticketSaleClient.listByEvent(
				this.eventId,
				signal,
			)
			if (signal.aborted) return
			this.now = new Date()
			this.tickets = tickets
		} catch (err) {
			if (signal.aborted) return
			// The section falls back to the sign-up hint without a sale.
			this.logger.warn('Ticket sale read failed', {
				eventId: this.eventId,
				error: err,
			})
		}
	}

	/**
	 * Load the fan's follows so each performer's control shows whether it is
	 * already followed. A guest's follows are local; a signed-in fan's come
	 * from the backend, which no other surface may have loaded yet when the
	 * fan lands here from a shared link.
	 */
	private async loadFollowed(signal: AbortSignal): Promise<void> {
		try {
			await this.authService.ready
			if (signal.aborted) return
			await this.followStore.listFollowed(signal)
		} catch (err) {
			if (signal.aborted) return
			this.logger.warn('Follow list read failed', { error: err })
		}
		// On failure the controls still work; they just start from what the
		// store already holds.
		if (!signal.aborted) this.followsLoaded = true
	}

	/** Load the fan's tickets; true when they were read. */
	private async loadPurchasedTickets(signal: AbortSignal): Promise<boolean> {
		try {
			await this.authService.ready
			if (signal.aborted || !this.authService.isAuthenticated) return false
			await this.purchasedTickets.load(signal)
			return true
		} catch (err) {
			if (signal.aborted) return false
			// The purchased line is optional; the page stands without it.
			this.logger.warn('Ticket read failed', { error: err })
			return false
		}
	}

	/**
	 * Once the sales and the fan's tickets are read, find the seat type the
	 * fan already holds or applied for: the section then offers only it.
	 */
	private async loadHeldSeatType(
		sale: Promise<void>,
		purchased: Promise<boolean>,
		signal: AbortSignal,
	): Promise<void> {
		const [, ticketsLoaded] = await Promise.all([sale, purchased])
		if (signal.aborted || !ticketsLoaded) return
		const held = await this.heldSeatTypes.heldTickets(
			this.eventId,
			this.tickets,
			signal,
			true,
		)
		if (!signal.aborted) this.heldStock = held?.stock ?? null
	}

	/**
	 * Once the sales are read, find whether the signed-in fan has a resale
	 * entry waiting for a draw for one of the event's stocks.
	 */
	private async loadResaleApplied(
		sale: Promise<void>,
		signal: AbortSignal,
	): Promise<void> {
		try {
			await Promise.all([sale, this.authService.ready])
			if (signal.aborted || !this.authService.isAuthenticated) return
			if (!this.tickets.stocks.some((s) => s.resaleOpen)) return
			const stocks = new Set(this.tickets.stocks.map((s) => s.id))
			const { entries } = await this.resaleEntryClient.list(signal)
			if (signal.aborted) return
			this.resaleApplied = entries.some(
				(e) => e.state === 'entered' && stocks.has(e.ticketStockId),
			)
		} catch (err) {
			if (signal.aborted) return
			// The action still opens the resale screen, which shows the entry.
			this.logger.warn('Resale entries read failed', { error: err })
		}
	}

	// --- Derived view ---

	private get lang(): string {
		return this.userStore.currentLanguage
	}

	public get dateLabel(): string {
		return this.event ? formatEventDate(this.event, this.lang) : ''
	}

	public get openTimeLabel(): string {
		return this.event ? eventTimesText(this.event, this.lang).open : ''
	}

	public get startTimeLabel(): string {
		return this.event ? eventTimesText(this.event, this.lang).start : ''
	}

	/** The Venue zone's name and the viewer's times, when the offsets differ. */
	public get zoneLabel(): string {
		return this.event ? eventTimesText(this.event, this.lang).zone : ''
	}

	public get prefecture(): string {
		return this.event ? prefectureLabel(this.event, this.lang) : ''
	}

	public get mapsUrl(): string {
		return this.event ? googleMapsUrl(this.event, this.lang) : '#'
	}

	public get isCancelled(): boolean {
		return this.event?.cancelled ?? false
	}

	public get isEnded(): boolean {
		return this.event ? isEnded(this.event) : false
	}

	/** The ticket section is shown unless the event has ended. */
	public get showTicketSection(): boolean {
		return !this.isEnded
	}

	/** Issued tickets the signed-in fan holds for this event. */
	public get purchasedCount(): number {
		if (!this.authService.isAuthenticated) return 0
		return this.purchasedTickets.countFor(this.event?.id)
	}

	public get isGuest(): boolean {
		return !this.authService.isAuthenticated
	}

	/**
	 * The sale the ticket section shows: the open one, otherwise the next to
	 * open, otherwise the last that ended. None for a cancelled concert.
	 */
	public get shownSale(): TicketSale | null {
		return this.isCancelled ? null : currentSale(this.tickets.sales, this.now)
	}

	/** True while the shown sale's window is open. */
	public get isSaleOpen(): boolean {
		const sale = this.shownSale
		return sale !== null && isWindowOpen(sale, this.now)
	}

	/** True before the shown sale's window opens. */
	public get isSaleUpcoming(): boolean {
		const sale = this.shownSale
		return sale !== null && sale.saleStartTime.getTime() > this.now.getTime()
	}

	/** True once the shown sale's window has closed. */
	public get isSaleEnded(): boolean {
		const sale = this.shownSale
		return sale !== null && hasEnded(sale, this.now)
	}

	/** The event's per-account limit, across every sale; 0 when unknown. */
	public get perAccountLimit(): number {
		return this.tickets.perAccountLimit ?? 0
	}

	/**
	 * Each TicketStock of the event under the shown sale, with whether it is
	 * offered: only the held seat type once the fan holds or applied for one.
	 */
	public get stockRows(): StockRow[] {
		const sale = this.shownSale
		const event = this.event
		if (!sale || !event) return []
		const held = this.heldStock
		return this.tickets.stocks.map((stock) => ({
			stock,
			price: formatYenAmount(stock.price, this.lang),
			offered: held === null || held.id === stock.id,
			actionUrl:
				sale.method === 'lottery'
					? `/concerts/${event.id}/lottery-entries/new?sale=${sale.id}&stock=${stock.id}`
					: `/concerts/${event.id}/checkout?stock=${stock.id}`,
			resaleUrl: `/concerts/${event.id}/resale-entries/new?stock=${stock.id}`,
		}))
	}

	/** The sale start in the viewer's zone, e.g. "11月1日(日) 10:00". */
	public get saleStartLabel(): string {
		const sale = this.shownSale
		return sale
			? formatSaleStart(sale.saleStartTime, sale.timeZone, this.lang)
			: ''
	}

	/** The sale end in the viewer's zone. */
	public get saleEndLabel(): string {
		const sale = this.shownSale
		return sale
			? formatSaleStart(sale.saleEndTime, sale.timeZone, this.lang)
			: ''
	}

	public get dateNav(): DateNavMode {
		return dateNavMode(this.seriesEvents)
	}

	public get dateTabs(): ConcertDateTab[] {
		return this.seriesEvents.map((e) => ({
			id: e.id,
			label: formatTabDate(e, this.lang),
			selected: e.id === this.event?.id,
			cancelled: e.cancelled,
		}))
	}

	/** The Series' other Events, for a Series with more dates than tabs. */
	public get otherDates(): { id: string; label: string; cancelled: boolean }[] {
		return this.seriesEvents
			.filter((e) => e.id !== this.event?.id)
			.map((e) => ({
				id: e.id,
				label: formatEventDate(e, this.lang),
				cancelled: e.cancelled,
			}))
	}

	/** Where "the artist's other concerts" leads: the Home timetable for them. */
	public get otherConcertsUrl(): string {
		const id = this.event?.performers[0]?.id
		return id ? `/timetable?artists=${encodeURIComponent(id)}` : '/timetable'
	}

	/**
	 * Ids of the artists the fan follows. The template reads `.has(id)` on this
	 * getter rather than calling a method, so the binding observes the store's
	 * follow list and updates when a follow changes.
	 */
	public get followedIds(): ReadonlySet<string> {
		return this.followStore.followedIds
	}

	public isFollowed(performer: ConcertPerformer): boolean {
		return this.followedIds.has(performer.id)
	}

	// --- Actions ---

	public async toggleFollow(performer: ConcertPerformer): Promise<void> {
		if (this.followUpdatingId || !this.followsLoaded) return
		this.followUpdatingId = performer.id
		const artist: Artist = {
			id: performer.id,
			name: performer.name,
			mbid: performer.mbid,
		}
		try {
			if (this.isFollowed(performer)) {
				await this.followStore.unfollow(performer.id)
			} else {
				await this.followStore.follow(artist)
			}
		} catch (err) {
			if (reportFollowRefusal(err, artist, this.ea, this.failureSnack)) return
			this.logger.warn('Follow toggle failed', {
				artistId: performer.id,
				error: err,
			})
			this.failureSnack.show('concert.follow.failed', err)
		} finally {
			this.followUpdatingId = ''
		}
	}

	/** The canonical URL of this concert page, without any query. */
	private get canonicalUrl(): string {
		return this.event
			? canonicalEventUrl(window.location.origin, this.event.id)
			: ''
	}

	/** The address the share control hands over: this page, named as a share. */
	public get shareUrl(): string {
		return this.event
			? shareAddress(
					window.location.origin,
					`/concerts/${this.event.id}`,
					'concert',
				)
			: ''
	}

	/** Share with the Web Share API, or copy the link where it is missing. */
	public async share(): Promise<void> {
		if (!this.event) return
		const eventId = this.event.id
		const report = (
			method: ConcertSharedProps['method'],
			outcome: ConcertSharedProps['outcome'],
		): void => {
			this.analytics.capture(Events.ConcertShared, {
				event_id: eventId,
				method,
				outcome,
			})
		}
		const url = this.shareUrl
		if (typeof navigator.share === 'function') {
			try {
				await navigator.share({ title: this.event.title, url })
				report('share_sheet', 'completed')
			} catch (err) {
				// A dismissed share sheet is not an error.
				if ((err as Error).name === 'AbortError') {
					report('share_sheet', 'cancelled')
				} else {
					this.logger.warn('Share failed', { error: err })
					report('share_sheet', 'failed')
				}
			}
			return
		}
		try {
			await navigator.clipboard.writeText(url)
			report('copy_link', 'completed')
			this.ea.publish(new Snack(this.i18n.tr('concert.share.copied')))
		} catch (err) {
			this.logger.warn('Copy link failed', { error: err })
			report('copy_link', 'failed')
			this.failureSnack.show('concert.share.failed', err)
		}
	}

	/** Download the event as an .ics calendar file. */
	public addToCalendar(): void {
		if (!this.event) return
		this.analytics.capture(Events.ConcertCalendarAdded, {
			event_id: this.event.id,
			surface: 'concert_page',
		})
		// The calendar entry keeps the plain address: it is the fan's own note,
		// not a share.
		const blob = new Blob([buildIcs(this.event, this.canonicalUrl)], {
			type: 'text/calendar;charset=utf-8',
		})
		const href = URL.createObjectURL(blob)
		const a = document.createElement('a')
		a.href = href
		a.download = `liverty-music-${this.event.id}.ics`
		a.click()
		URL.revokeObjectURL(href)
	}

	/**
	 * Start sign-up from this page: the fan comes back to this concert page.
	 */
	public async signUp(): Promise<void> {
		if (!this.event) return
		this.errorReporter.addBreadcrumb('action', 'start_sign_up')
		await this.authService.signUp({
			returnTo: `/concerts/${this.event.id}`,
			uiLocales: currentLanguage(this.i18n),
			source: 'concert_page',
		})
	}
}

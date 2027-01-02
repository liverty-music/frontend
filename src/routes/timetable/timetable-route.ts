import { I18N } from '@aurelia/i18n'
import { IRouter, type Params, type RouteNode } from '@aurelia/router'
import {
	ILogger,
	newInstanceOf,
	observable,
	queueTask,
	resolve,
	watch,
} from 'aurelia'

import { IHistory } from '../../adapter/browser/history'
import { ILocalStorage } from '../../adapter/storage/local-storage'
import type { ArtistFilterBar } from '../../components/artist-filter-bar/artist-filter-bar'
import type { ConcertSheet } from '../../components/concert-sheet/concert-sheet'
import type { PageHelp } from '../../components/page-help/page-help'
import { LazySharePreview } from '../../components/share-preview/lazy-share-preview'
import type { SharePreview } from '../../components/share-preview/share-preview'
import type { TimetableGrid } from '../../components/timetable-grid/timetable-grid'
import { StorageKeys } from '../../constants/storage-keys'
import type { Artist, CountedArtist } from '../../entities/artist'
import type {
	Concert,
	DateGroup,
	HypeLevel,
	JourneyStatus,
	TimetableAnchor,
} from '../../entities/concert'
import { isJourneyStatus } from '../../entities/ticket-journey'
import { type FailureCause, failureCause } from '../../failure/failure-cause'
import { IFailureSnack } from '../../failure/failure-snack'
import {
	Events,
	IAnalyticsService,
} from '../../lib/analytics/analytics-service'
import {
	type CalendarDate,
	formatDateInput,
	parseDateInput,
	todayCalendarDate,
} from '../../lib/plain-date'
import { shareAddress } from '../../lib/share/share-address'
import { pathOf } from '../../route-specs'
import {
	helpAction,
	IActionMenuService,
	type MenuAction,
} from '../../services/action-menu-service'
import { IAuthService } from '../../services/auth-service'
import { IBottomSheetTracker } from '../../services/bottom-sheet-tracker'
import { IConcertStore } from '../../services/concert-store'
import { IFollowStore } from '../../services/follow-store'
import { IOnboardingService } from '../../services/onboarding-service'
import { IPromptCoordinator } from '../../services/prompt-coordinator'
import { IPurchasedTicketStore } from '../../services/purchased-ticket-store'
import { IResumeRevalidator } from '../../services/resume-revalidator'
import { ITicketJourneyStore } from '../../services/ticket-journey-store'
import { IUserStore } from '../../services/user-store'
import { CONCERT_QUERY_PARAM } from '../../util/concert-sheet-link'
import { type LineupCounts, QuestBoard } from './quest-board'
import type { LineupImage } from './share/lineup-image'
import { lineupWords } from './share/lineup-words'
import {
	hasUpcomingConcert,
	lineupYear,
	type LiveLineup,
	liveLineup,
	pickCandidates,
	STUB_COUNT,
} from './share/live-lineup'

export class TimetableRoute {
	public dateGroups: DateGroup[] = []
	/** Beam-effect state; @observable so the FAB toggle item reflects it live. */
	@observable public showBeams = false
	@observable public filteredArtistIds: string[] = []
	@observable public filteredStatuses: JourneyStatus[] = []
	/**
	 * The active lower bound of the timetable. Defaults to the client's local
	 * date, which the date filter shows but ListFollowed never receives (the
	 * default view sends no `from`); a past date widens the timetable into the
	 * past and is sent. Restored from the `from` URL query param on load. Unlike the
	 * artist/journey facets (client-side narrowing), changing this re-fetches.
	 */
	@observable public fromDate: CalendarDate = todayCalendarDate()
	/**
	 * The date `fromDate` holds when the fan chose none. Kept apart from
	 * "today", so a page left open past midnight still asks for the default view.
	 */
	private defaultFrom: CalendarDate = this.fromDate
	public needsRegion = false
	public isLoading = false
	/**
	 * True once a load has settled (succeeded or failed), making "zero groups"
	 * meaningful. The template gates its empty states on this instead of on
	 * `dateGroups.length === 0 && !isLoading`, which cannot tell "not assigned
	 * yet" from "genuinely zero" and so flashes an empty state on re-entry.
	 * Kept separate from `isLoading` deliberately: `isLoading` also guards
	 * refreshInBackground(), so reusing it to drive the skeleton would suppress
	 * the background refresh.
	 */
	public hasSettled = false
	/**
	 * Cached timetable parked by loadData()'s fast path, waiting to be reflected
	 * from the component lifecycle (`binding()`). Never assigned to `dateGroups`
	 * inside the pre-activation `loading()` hook: render state belongs to the
	 * component lifecycle, not to the router's.
	 */
	private pendingCachedGroups: DateGroup[] | null = null
	/** Set once a background refresh has assigned fresher groups, so a later cache reflection cannot clobber them. */
	private freshGroupsLanded = false
	/** Whether the view is attached, so a same-instance reload knows to reflect immediately. */
	private isAttached = false
	// Readiness latch flipped true by loadData() once a successful (non-abort)
	// fetch settles and isLoading has cleared. Its @observable change handler
	// re-anchors the data-ready side effects (celebration + completion latch) to
	// observed data arrival, replacing the old attached()-timing assumption that
	// loading() had already awaited the fetch.
	@observable public timetableLoaded = false
	public loadError: FailureCause | null = null
	// Celebration overlay state (gated on timetable readiness).
	public showCelebration = false
	public celebrationMessage = ''
	public celebrationSubMessage = ''
	public celebrationHint = ''

	public detailSheet: ConcertSheet | undefined
	// The filter + help surfaces stay owned by the timetable (their sheets and
	// bindings are unchanged); only their triggers moved into the FAB launcher.
	public filterBar: ArtistFilterBar | undefined
	public pageHelp: PageHelp | undefined
	/** The My Timetable highway, for saving the fan's scroll place on the way out. */
	public highway: TimetableGrid | undefined
	/**
	 * The date the fan left the timetable on, handed to the highway so it builds
	 * its first window around that date and opens on it. Read in `binding()`.
	 */
	public timetableAnchor: TimetableAnchor | null = null
	/** `followStore.merges` when the concerts were last asked for, if they were. */
	private mergesAtLoad: number | null = null

	/** Disposer for this route's contributed FAB actions; released in detaching(). */
	private fabDisposer: (() => void) | null = null

	/**
	 * Concert id from a `/timetable?concert=:id` deep-link, pending resolution against the
	 * authoritative concert fetch. Null when navigated to a bare `/timetable` or
	 * during onboarding. Self-clears once resolved so a PWA resume / background
	 * refresh never re-opens the sheet. See resolvePendingDeepLink.
	 */
	private pendingConcertId: string | null = null

	private readonly logger = resolve(ILogger).scopeTo('TimetableRoute')
	private readonly failureSnack = resolve(IFailureSnack)
	public readonly i18n = resolve(I18N)
	private readonly authService = resolve(IAuthService)
	private readonly concertService = resolve(IConcertStore)
	private readonly actionMenu = resolve(IActionMenuService)
	private readonly followStore = resolve(IFollowStore)
	private readonly journeyStore = resolve(ITicketJourneyStore)
	private readonly purchasedTickets = resolve(IPurchasedTicketStore)
	private readonly onboarding = resolve(IOnboardingService)
	private readonly sheets = resolve(IBottomSheetTracker)
	/** Its home-area prompt flag keeps the empty states off the prompt's spot. */
	public readonly prompts = resolve(IPromptCoordinator)
	/** The share preview sheet, composed by the view. */
	public readonly sharePreview = new LazySharePreview()
	/** Stops waiting for the screen to be clear, while onTimetableReady waits. */
	private stopWaitingForScreen: (() => void) | null = null
	public readonly userStore = resolve(IUserStore)
	private readonly storage = resolve(ILocalStorage)
	private readonly history = resolve(IHistory)
	private readonly router = resolve(IRouter)
	private readonly resumeRevalidator = resolve(IResumeRevalidator)
	private readonly analytics = resolve(IAnalyticsService)
	private abortController: AbortController | null = null
	/** The quest tickets of this visit. */
	public readonly quests = resolve(newInstanceOf(QuestBoard))

	public get isOnboarding(): boolean {
		return this.onboarding.isOnboarding
	}

	public get isAuthenticated(): boolean {
		return this.authService.isAuthenticated
	}

	/**
	 * An unauthenticated visitor with zero followed artists. Under the soft gate
	 * the timetable is always reachable; this surfaces an in-page empty-state CTA
	 * toward discovery instead of a guard redirect.
	 */
	public get showGuestEmptyState(): boolean {
		return !this.isAuthenticated && this.followStore.followedCount === 0
	}

	public get followedArtists(): Artist[] {
		return this.followStore.followedArtists
	}

	public get filteredDateGroups(): DateGroup[] {
		if (this.userStore.accountFailed) return []
		const ids = new Set(this.filteredArtistIds)
		const statuses = new Set(this.filteredStatuses)
		const noArtist = ids.size === 0
		const noStatus = statuses.size === 0

		// One `keep` predicate combining both facets: artist (OR within) AND
		// journey (OR within). The leading `!!c.artistId` guard always strips
		// blank-artistId concerts before rendering. Post-v0.41.0 `concertFrom`
		// returns `artistId: ''` when no performer resolved against the user's
		// artistMap (ID-namespace mismatch, schema-skew rollout window) — those
		// rows have no usable artist context and would render as ghost cards
		// with empty names, so they never surface on the timetable.
		const keep = (c: Concert): boolean =>
			!!c.artistId &&
			(noArtist || ids.has(c.artistId)) &&
			(noStatus ||
				(c.journeyStatus !== undefined && statuses.has(c.journeyStatus)))

		return this.dateGroups
			.map((g) => ({
				...g,
				home: g.home.filter(keep),
				nearby: g.nearby.filter(keep),
				away: g.away.filter(keep),
			}))
			.filter((g) => g.home.length + g.nearby.length + g.away.length > 0)
	}

	/**
	 * Whether the share action is offered: to a signed-in fan whose timetable
	 * shows a concert still to come. A guest marks no concert, so their images
	 * would always be empty.
	 */
	public get isShareable(): boolean {
		return this.isAuthenticated && hasUpcomingConcert(this.filteredDateGroups)
	}

	/** Rejects when the chunk cannot be fetched (offline, or a deploy). */
	private async loadSharePreview(): Promise<SharePreview> {
		try {
			return await this.sharePreview.load()
		} catch (err) {
			this.logger.error('The share preview could not be loaded', { error: err })
			throw err
		}
	}

	/**
	 * Share the live lineup: with fewer than 3 concerts in it and some to offer,
	 * the screen where the fan tears tickets; otherwise the share preview with
	 * the two images of the concerts the fan's Ticket Journeys mark, whatever
	 * the filters show (timetable "Share an image of upcoming concerts").
	 */
	public async openShare(): Promise<void> {
		if (await this.offersPicking()) {
			await this.router.load(pathOf('timetable-pick'))
			return
		}
		// Without waiting when the preload got there first.
		let preview: SharePreview
		try {
			preview = this.sharePreview.view ?? (await this.loadSharePreview())
		} catch (err) {
			this.failureSnack.show('sharePreview.failed', err)
			return
		}
		const year = lineupYear()
		const tr = (key: string, options?: Record<string, unknown>): string =>
			this.i18n.tr(key, options)
		const hashtag = tr('lineupShare.hashtag', { year })
		// Whether the images the preview last drew show a display name.
		let drawnWithName = false
		preview.open({
			kind: 'timetable',
			screen: 'timetable',
			heading: tr('lineupShare.heading'),
			hashtag,
			address: shareAddress(
				window.location.origin,
				`/${pathOf('welcome')}`,
				'timetable',
			),
			load: async () => {
				const { lineup } = await this.readLiveLineup()
				if (lineup.concerts.length === 0) {
					return {
						images: [],
						itemCount: 0,
						emptyMessage: tr('lineupShare.empty', { year: lineup.year }),
					}
				}
				const text = lineupWords(this.i18n)
				const displayName = this.userStore.currentDisplayName ?? undefined
				drawnWithName = displayName !== undefined
				const image: LineupImage = { lineup, displayName, text }
				// The drawing code is fetched when a fan first shares: it is not
				// needed for the first screen.
				const { renderPoster, renderTimetableGrid } =
					await import('./share/lineup-image')
				const artists = [...new Set(lineup.concerts.map((c) => c.artist))]
				const alt = (name: string): string => `${name}: ${artists.join(', ')}`
				return {
					itemCount: lineup.concerts.length,
					images: [
						{
							id: 'poster',
							name: tr('lineupShare.poster'),
							alt: alt(tr('lineupShare.poster')),
							fileName: 'liverty-lineup-poster.png',
							draw: () => renderPoster(image),
						},
						{
							id: 'timetable',
							name: tr('lineupShare.timetable'),
							alt: alt(tr('lineupShare.timetable')),
							fileName: 'liverty-lineup-timetable.png',
							draw: () => renderTimetableGrid(image),
						},
					],
				}
			},
			report: (outcome, images, concertCount) => {
				this.analytics.capture(Events.TimetableShared, {
					outcome,
					screen: 'timetable',
					concert_count: concertCount,
					images:
						images.length > 1 ? 'both' : (images[0] as 'poster' | 'timetable'),
					has_display_name: drawnWithName,
				})
			},
		})
	}

	/**
	 * Whether the share action opens the screen for picking concerts. A read
	 * that fails leaves it to the preview, which says so and offers a retry.
	 */
	private async offersPicking(): Promise<boolean> {
		try {
			const { lineup, offered } = await this.readLiveLineup()
			return lineup.concerts.length + lineup.more < STUB_COUNT && offered > 0
		} catch (err) {
			this.logger.warn('Reading the live lineup failed', { error: err })
			return false
		}
	}

	/**
	 * The concerts of the live lineup images, and how many could be added.
	 * Read here rather than taken from the screen: Timetable's filters do not
	 * apply to them, and a failure to read the Ticket Journeys, which the
	 * screen shrugs off, has to be said.
	 */
	private async readLiveLineup(): Promise<{
		lineup: LiveLineup
		offered: number
	}> {
		const [groups] = await Promise.all([
			this.concertService.listFollowed(),
			this.journeyStore.load(),
			this.followStore.listFollowed(),
		])
		const { journeyMap: journeys } = this.journeyStore
		const { follows } = this.followStore
		const dates = this.concertService.toDateGroups(groups, follows)
		const hypes = new Map([...follows].map(([id, follow]) => [id, follow.hype]))
		return {
			lineup: liveLineup(dates, journeys, hypes),
			offered: pickCandidates(dates, journeys, hypes).length,
		}
	}

	/**
	 * Followed artists projected with their upcoming-concert count, computed over
	 * the *unfiltered* `dateGroups` so counts stay stable as the user toggles
	 * chips. Zero-concert artists are hidden; the rest are sorted by count
	 * descending, ties broken by name ascending. A plain getter — Aurelia 2
	 * auto-tracks the observable `dateGroups`/`followedArtists` it reads.
	 */
	public get countedArtists(): CountedArtist[] {
		const counts = new Map<string, number>()
		for (const group of this.dateGroups) {
			for (const concert of [...group.home, ...group.nearby, ...group.away]) {
				if (!concert.artistId) continue
				counts.set(concert.artistId, (counts.get(concert.artistId) ?? 0) + 1)
			}
		}
		return this.followedArtists
			.map((artist) => ({
				id: artist.id,
				name: artist.name,
				count: counts.get(artist.id) ?? 0,
			}))
			.filter((artist) => artist.count > 0)
			.sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
	}

	/**
	 * Single URL writer for both facets. Driven by one `@watch` keyed on a
	 * composite of both arrays so two selections committed in the same tick
	 * (e.g. on confirm) collapse into a single async-batched `replaceState`,
	 * never a double write that drops one facet. Params are omitted when empty.
	 */
	@watch(
		(vm: TimetableRoute) =>
			`${vm.filteredArtistIds.join(',')}|${vm.filteredStatuses.join(',')}|${formatDateInput(vm.fromDate)}`,
	)
	protected syncFilterUrl(): void {
		const parts: string[] = []
		if (this.filteredArtistIds.length > 0) {
			parts.push(`artists=${this.filteredArtistIds.join(',')}`)
		}
		if (this.filteredStatuses.length > 0) {
			parts.push(`journey=${this.filteredStatuses.join(',')}`)
		}
		// The date filter is a URL param only when it deviates from the today-onward
		// default; clearing it back to today drops the param (and reverts the view).
		if (!this.isDefaultFrom()) {
			parts.push(`from=${formatDateInput(this.fromDate)}`)
		}
		const url =
			parts.length > 0 ? `/timetable?${parts.join('&')}` : '/timetable'
		this.history.replaceState(null, '', url)
	}

	/**
	 * The `from` sent to ListFollowed: none for the default view, so the server
	 * applies each concert's own Venue's current date, and the chosen date only
	 * when the fan looked back or ahead. The device's date is never sent as
	 * "today": it is not the current date at a Venue in another time zone.
	 */
	private get sentFrom(): CalendarDate | undefined {
		return sameCalendarDate(this.fromDate, this.defaultFrom) ||
			this.isDefaultFrom()
			? undefined
			: this.fromDate
	}

	/** Whether the active `from` equals the client's local date (the default view). */
	private isDefaultFrom(): boolean {
		return sameCalendarDate(this.fromDate, todayCalendarDate())
	}

	/**
	 * The filter sheet committed a new date lower bound. Unlike the artist/journey
	 * facets (pure client-side narrowing over the loaded set), a `from` change alters
	 * what the server returns, so re-fetch. The store cache is keyed by `from`, so a
	 * previously loaded window returns instantly; a new window fetches once. The
	 * rendered timetable is keyed by `from` too (see timetableKey), so the previous
	 * window is never repainted. When the new window cannot be read, the error
	 * takes the place of the previous one. The @watch above then syncs the new
	 * date to the URL (or removes the param when back to today).
	 */
	public onDateFilterChanged(event: CustomEvent<CalendarDate>): void {
		const from = event.detail
		if (sameCalendarDate(from, this.fromDate)) return
		this.fromDate = from
		void this.loadData()
	}

	/**
	 * The route's own inputs to a rendered timetable: the home area (it decides
	 * the HOME / NEAR / AWAY lanes) and the date window. The session cache of
	 * the rendered timetable is read only under the same key, so choosing a
	 * home area or another window never paints the timetable built before it.
	 * The follow set is the follow store's input: every follow change, guest or
	 * signed in, invalidates the cache there (it is not known here before the
	 * follow list has loaded).
	 */
	private timetableKey(): string {
		return [
			this.userStore.currentHome ?? '',
			formatDateInput(this.fromDate),
		].join('|')
	}

	public toggleBeams(): void {
		this.showBeams = !this.showBeams
		this.storage.setItem(
			StorageKeys.beamsEnabled,
			this.showBeams ? 'true' : 'false',
		)
	}

	/**
	 * Build this route's FAB launcher action set for the current context. The
	 * first action sits closest to the FAB on the thumb arc: beam, filter,
	 * share, help. The filter is left out during onboarding
	 * (timetable-artist-filter spec: "Filter still suppressed during
	 * onboarding"); the beam is not. Share is offered only while the timetable
	 * shows a concert still to come.
	 */
	private buildMenuActions(): MenuAction[] {
		const actions: MenuAction[] = [
			{
				id: 'beam',
				labelKey: 'actionMenu.beam',
				icon: 'spotlight',
				kind: 'toggle',
				isOn: () => this.showBeams,
				invoke: () => this.toggleBeams(),
			},
		]
		if (!this.isOnboarding) {
			actions.push({
				id: 'filter',
				labelKey: 'actionMenu.filter',
				icon: 'filter',
				kind: 'command',
				isOn: () => this.filterBar?.isFilterActive ?? false,
				invoke: () => this.filterBar?.openSheet(),
			})
		}
		if (this.isShareable) {
			actions.push({
				id: 'share',
				labelKey: 'actionMenu.share',
				icon: 'share',
				kind: 'command',
				invoke: () => this.openShare(),
			})
		}
		actions.push(helpAction(() => this.pageHelp?.open()))
		return actions
	}

	/**
	 * (Re-)contribute this route's actions to the launcher. Owner-keyed, so an
	 * onboarding transition replaces the set without accumulating (design D2).
	 * Re-runs on the context @watch below and on attach.
	 */
	private registerMenuActions(): void {
		this.fabDisposer?.()
		this.fabDisposer = this.actionMenu.register(this, this.buildMenuActions())
	}

	/**
	 * Re-register the FAB actions whenever the onboarding state changes, so the
	 * launcher never shows a stale or duplicated set (the filter joins once
	 * onboarding ends).
	 */
	@watch((vm: TimetableRoute) => vm.isOnboarding)
	protected onFabContextChanged(): void {
		this.registerMenuActions()
	}

	/**
	 * Concerts arrive after the actions were registered, and the filters can
	 * hide them all: add or drop the share action then.
	 */
	@watch((vm: TimetableRoute) => vm.isShareable)
	protected onShareableChanged(): void {
		if (this.isAttached) this.registerMenuActions()
	}

	public async loading(_params?: Params, next?: RouteNode): Promise<void> {
		this.showBeams = this.storage.getItem(StorageKeys.beamsEnabled) === 'true'
		// Fetched ahead of the tap, which tries again and tells a failure.
		void this.loadSharePreview().catch(() => {})

		// Deep-link target from `/timetable?concert=:id` (e.g. a tapped push
		// notification). Recorded here but resolved only after the authoritative
		// listFollowed fetch settles (see resolvePendingDeepLink), never off the
		// cache paint. Suppressed during onboarding, mirroring the query-param
		// handling below.
		this.pendingConcertId = this.isOnboarding
			? null
			: (next?.queryParams.get(CONCERT_QUERY_PARAM) ?? null)

		// Restore filters from URL query params (ignored during onboarding)
		if (!this.isOnboarding && next) {
			const rawArtists = next.queryParams.get('artists')
			this.filteredArtistIds = rawArtists
				? rawArtists.split(',').filter(Boolean)
				: []

			// Journey filter is authenticated-only: a guest's `journey` param has
			// no effect, so it can never narrow their highway to an empty state.
			// Unknown tokens are silently dropped; valid ones still apply.
			const rawJourney = this.authService.isAuthenticated
				? next.queryParams.get('journey')
				: null
			this.filteredStatuses = rawJourney
				? rawJourney.split(',').filter(isJourneyStatus)
				: []

			// Restore the date lower bound from the `from` param. Missing/malformed
			// values are ignored (parseDateInput returns null) and fall back to the
			// client's local date (today onward). Setting this before loadData() means
			// the first fetch uses the restored window; the @watch above then writes
			// the (unchanged) URL back, a no-op.
			const rawFrom = next.queryParams.get('from')
			const parsedFrom = rawFrom ? parseDateInput(rawFrom) : null
			this.defaultFrom = todayCalendarDate()
			this.fromDate = parsedFrom ?? this.defaultFrom
		}

		// Without a home area the concerts have no lanes yet; the home-area prompt
		// asks for one (router hook, `needsHomeArea`).
		this.needsRegion = this.userStore.needsHome

		// Fire-and-forget. loadData() self-selects the fast path (cache paint +
		// background refresh) or the cold-load path (spinner + full fetch).
		void this.loadData()
	}

	public async loadData(): Promise<void> {
		this.mergesAtLoad = this.followStore.merges
		this.abortController?.abort()
		this.abortController = new AbortController()

		// Fast path: we have a previous render for this user. The groups are parked
		// here rather than assigned, because loadData() is reached from loading() —
		// a PRE-ACTIVATION router hook, which must not assign render state.
		// binding() reflects them instead (see reflectCachedGroups), so the first
		// render already shows the timetable; that render is bounded by the
		// highway's date window, whatever the number of cached dates.
		// The rendered timetable lives in the ConcertStore singleton, which
		// survives TimetableRoute re-instantiation on every navigation, and is
		// read only for the inputs it was built from (timetableKey).
		const cachedDateGroups = this.concertService.peekDateGroups(
			this.timetableKey(),
		)
		if (cachedDateGroups !== null && !this.needsRegion) {
			this.pendingCachedGroups = cachedDateGroups
			this.freshGroupsLanded = false
			// An aborted cold load leaves its flag behind, and the refresh below
			// would skip while it is set.
			this.isLoading = false
			this.loadError = null
			// Already attached (a same-instance reload, e.g. the date filter) — there
			// is no upcoming activation to reflect on, so do it now.
			if (this.isAttached) this.reflectCachedGroups()
			void this.refreshInBackground()
			return
		}

		// Cold load: first visit, or home area, date window or follows changed. A
		// page error stays until this load has an answer.
		this.pendingCachedGroups = null
		this.hasSettled = false
		this.isLoading = true
		// Reset so every load produces a fresh false→true transition; the
		// home-chosen path loads twice and the second arrival must
		// still re-fire the gated handler.
		this.timetableLoaded = false
		const signal = this.abortController.signal

		let succeeded = false
		try {
			const groups = await this.loadTimetableEvents(signal)
			// A later load owns the screen: this answer is stale.
			if (signal.aborted) return
			this.dateGroups = groups
			this.loadError = null
			this.logger.info('Timetable loaded', {
				groups: this.dateGroups.length,
			})
			succeeded = true
		} catch (err) {
			// An aborted read fails as a canceled ConnectError or an AbortError.
			if (signal.aborted) return
			this.logger.error('Failed to load timetable', { error: err })
			// What is on screen was built for another date, home area or follows:
			// under the new date it would read as that date's concerts.
			this.dateGroups = []
			this.loadError = failureCause(err)
		} finally {
			if (!signal.aborted) this.isLoading = false
		}

		// Flip AFTER isLoading clears so the gated handler never evaluates the
		// celebration over a still-loading spinner. Only on a genuine (non-abort)
		// successful load — an aborted load returns early above and leaves this
		// false so a stale arrival can't fire the celebration.
		if (succeeded) {
			this.timetableLoaded = true
			// Cold-load path resolved the authoritative fetch above — safe to act on
			// a pending `/timetable?concert=:id` deep-link now. The fast path resolves it in
			// refreshInBackground once the background fetch settles.
			this.resolvePendingDeepLink()
		}

		// A settled load — success or failure — is what makes "zero groups" mean
		// "genuinely empty" rather than "not assigned yet". The template gates its
		// empty states on this, never on `dateGroups.length` alone. An aborted load
		// returned early above and deliberately leaves this false.
		this.hasSettled = true
		// In the same task as the rows: the `@watch` runs after they have painted,
		// and a ticket placed then moves them.
		if (this.isAttached) this.showTickets()
		if (succeeded) this.reportFirstShown()
	}

	/** The User is here after all: read what was not shown without it. */
	@watch((vm: TimetableRoute) => vm.userStore.accountFailed)
	protected onAccountFailedChanged(failed: boolean): void {
		if (failed) return
		this.loadError = null
		this.needsRegion = this.userStore.needsHome
		void this.loadData()
	}

	/** Whether an error stands in the place of the concerts. */
	public get contentFailed(): boolean {
		return this.userStore.accountFailed || this.loadError !== null
	}

	/**
	 * Report the first time Timetable shows a concert on this device, with how
	 * many it shows (OpenSpec `route/timetable`, "The first Timetable with
	 * concerts is recorded"). Called wherever concerts arrive.
	 */
	private reportFirstShown(): void {
		// Without a home area the timetable is behind the home-area prompt.
		if (this.needsRegion) return
		if (this.storage.getItem(StorageKeys.timetableFirstShown) !== null) return
		const count = this.filteredDateGroups.reduce(
			(sum, g) => sum + g.home.length + g.nearby.length + g.away.length,
			0,
		)
		if (count === 0) return
		this.storage.setItem(StorageKeys.timetableFirstShown, 'true')
		this.analytics.capture(Events.TimetableFirstShown, {
			concert_count: count,
			is_guest: !this.authService.isAuthenticated,
		})
	}

	/**
	 * Reflect the cached timetable parked by loadData()'s fast path. Runs from the
	 * component lifecycle, before the first render (`binding()`), so re-entry paints
	 * the cached timetable directly instead of a skeleton and then the content.
	 * The highway builds only a window of it, around `timetableAnchor`, and
	 * positions itself there in its own `attached()` — nothing is forced to flush.
	 *
	 * Skipped when the background refresh already assigned fresher groups: the
	 * refresh is kicked off without awaiting, so on a fast connection — and always
	 * with a microtask-resolving test double — it can settle before this runs, and
	 * writing the cache afterwards would replace fresh data with stale.
	 */
	private reflectCachedGroups(): void {
		const cached = this.pendingCachedGroups
		this.pendingCachedGroups = null
		if (cached === null || this.freshGroupsLanded) return

		this.dateGroups = cached
		// A status may have been saved on another screen since this was drawn.
		this.onJourneyMapChanged(this.journeyStore.journeyMap)
		this.hasSettled = true
		this.timetableLoaded = true
		this.reportFirstShown()
	}

	/**
	 * Resolve a pending `/timetable?concert=:id` deep-link against the authoritative concert
	 * list once it has settled — from the cold-load await or the background refresh,
	 * never off the cache first-paint.
	 *
	 * On match: derive the artist filter from the concert, then open the detail
	 * sheet in a task queued behind that filter's URL write, so the sheet's pushed
	 * `concert=:id` URL is the final history entry and wins while the sheet is
	 * open (two URL writers race — the sheet must win; the filter URL applies
	 * after close). On no match
	 * (unfollowed after send, zero-date, or unresolved performer): degrade silently
	 * — no sheet, no error. The artist is only derivable from the concert, so with
	 * the concert absent there is nothing to filter to; the view is left unchanged.
	 *
	 * Self-clears pendingConcertId so a later PWA resume or background refresh never
	 * re-opens the sheet.
	 */
	private resolvePendingDeepLink(): void {
		const id = this.pendingConcertId
		if (!id) return
		this.pendingConcertId = null

		const concert = this.findConcertById(id)
		if (!concert?.artistId) return

		// A first-party concert has its own concert page and never opens the
		// sheet; a `/timetable?concert=:id` link to one is forwarded there.
		if (concert.isFirstParty) {
			void this.openConcertPage(concert, 'replace')
			return
		}

		this.filteredArtistIds = [concert.artistId]
		// Open the sheet as a queued task rather than after a synchronous flush.
		// The filter's URL write (`syncFilterUrl`) is queued by its @watch when
		// the filter is assigned, and the queue runs in order, so the sheet's
		// pushed `concert=:id` URL still lands after it and wins while the sheet
		// is open. A `runTasks()` here would also flush the filtered
		// timetable's render, and on a slow device that exceeds Aurelia's
		// 100 ms synchronous budget: the flush throws "Potential deadlock"
		// and drops every queued task — the render included.
		queueTask(() => this.detailSheet?.open(concert))
	}

	/** Find a concert by id across all lanes of the loaded date groups. */
	private findConcertById(id: string): Concert | undefined {
		for (const group of this.dateGroups) {
			const found =
				group.home.find((c) => c.id === id) ??
				group.nearby.find((c) => c.id === id) ??
				group.away.find((c) => c.id === id)
			if (found) return found
		}
		return undefined
	}

	private async loadTimetableEvents(
		signal?: AbortSignal,
		forceConcerts = false,
	): Promise<DateGroup[]> {
		this.logger.info('Loading timetable events')
		const key = this.timetableKey()

		const [groups, purchasedMap] = await Promise.all([
			forceConcerts
				? this.concertService.revalidateFollower(this.sentFrom)
				: this.concertService.listFollowed(this.sentFrom, signal),
			this.fetchPurchasedMap(signal),
			this.followStore.listFollowed(signal),
			this.loadJourneys(signal),
		])
		// A later load replaced this one: its concerts are not kept either.
		signal?.throwIfAborted()

		if (groups.length === 0) {
			this.logger.info('No concert groups returned')
			// Cache the empty result so re-entry shows the empty state immediately
			// rather than a spinner, then refreshes in the background.
			this.concertService.setDateGroups(key, [])
			return []
		}

		// Taken from the stores only now: a level or a status changed while the
		// concerts were still loading is drawn too.
		const result = this.concertService.toDateGroups(
			groups,
			this.followStore.follows,
			this.journeyStore.journeyMap,
			purchasedMap,
		)
		// Persist the rendered output in the singleton so the next TimetableRoute
		// instance (re-created on every navigation) paints instantly on re-entry.
		this.concertService.setDateGroups(key, result)
		return result
	}

	private async loadJourneys(signal?: AbortSignal): Promise<void> {
		// The store owns the journey map (network-first, guest→empty). A fetch
		// failure must not blank the timetable, so go on with what the store has.
		try {
			await this.journeyStore.load(signal)
		} catch (err) {
			this.logger.warn('Journey fetch failed, continuing without it', {
				error: err,
			})
		}
	}

	private async fetchPurchasedMap(
		signal?: AbortSignal,
	): Promise<Map<string, number>> {
		// One TicketService.List per timetable load drives the first-party purchased
		// badges. Like the journey map, a failure must not blank the timetable:
		// the cards then show no purchased badge.
		try {
			return await this.purchasedTickets.load(signal)
		} catch (err) {
			this.logger.warn('Ticket fetch failed, continuing without badges', {
				error: err,
			})
			return new Map()
		}
	}

	/**
	 * Re-derive concert groups when the user's effective language changes.
	 * This fires once after UserHydrationTask resolves preferredLanguage from the
	 * server — e.g. a user with preferredLanguage='en' on a device whose i18n
	 * locale defaulted to 'ja'. refreshInBackground re-runs toDateGroups over the
	 * already-cached RPC data (no network round-trip) with the correct lang value.
	 */
	@watch((vm: TimetableRoute) => vm.userStore.currentLanguage)
	protected onCurrentLanguageChanged(): void {
		void this.refreshInBackground()
	}

	/**
	 * A followed artist's hype level changed while the timetable is shown (the
	 * app raised it after a journey saved in the detail sheet, or the fan undid
	 * that raise): re-derive the timetable so the highlights follow the new
	 * level through the same matching as a load.
	 */
	@watch((vm: TimetableRoute) => vm.followStore.hypeByArtist)
	protected onHypeChanged(levels: ReadonlyMap<string, HypeLevel>): void {
		if (!this.isStale(levels) || this.hypeRefresh) return
		// The refresh reloads the follow list, which replaces this map again
		// before the fresh timetable lands; one refresh at a time is enough. A
		// level that changed after the refresh read the list is caught by the
		// re-check once a fresh timetable lands (a failed refresh lands none, so
		// it is not retried in a loop).
		const shown = this.dateGroups
		this.hypeRefresh = this.refreshInBackground().finally(() => {
			this.hypeRefresh = null
			if (this.dateGroups !== shown)
				this.onHypeChanged(this.followStore.hypeByArtist)
		})
	}

	/** Whether a shown concert's hype level differs from `levels`. */
	private isStale(levels: ReadonlyMap<string, HypeLevel>): boolean {
		return this.dateGroups.some((group) =>
			[...group.home, ...group.nearby, ...group.away].some((concert) => {
				const level = concert.artistId
					? levels.get(concert.artistId)
					: undefined
				return level !== undefined && level !== concert.hypeLevel
			}),
		)
	}

	/**
	 * The guest follows reached the account while this screen was open: a list
	 * read before that lacks their concerts, and so does one still on its way.
	 * Concerts already shown stay until the new list is here.
	 */
	@watch((vm: TimetableRoute) => vm.followStore.merges)
	protected onGuestFollowsMerged(): void {
		this.mergesAtLoad = this.followStore.merges
		if (this.isLoading || this.dateGroups.length === 0) {
			void this.loadData()
			return
		}
		// A refresh on its way holds the older list and could end after this one.
		this.abortController?.abort()
		this.abortController = new AbortController()
		void this.refreshInBackground()
	}

	/** The background refresh a hype change started, while it runs. */
	private hypeRefresh: Promise<void> | null = null

	/**
	 * Keep the concerts' rendered `journeyStatus` in sync with the single source
	 * of truth: when the store's observable map changes (e.g. a write from the
	 * detail sheet), re-stamp each concert in place so the timetable cards and
	 * journey filter reflect the change without a re-fetch or route re-entry.
	 */
	@watch((vm: TimetableRoute) => vm.journeyStore.journeyMap)
	protected onJourneyMapChanged(map: Map<string, JourneyStatus>): void {
		for (const group of this.dateGroups) {
			for (const concert of [...group.home, ...group.nearby, ...group.away]) {
				// A first-party card shows the purchased badge, not a journey.
				if (concert.id && !concert.isFirstParty) {
					concert.journeyStatus = map.get(concert.id)
				}
			}
		}
	}

	/**
	 * PWA-resume callback: force a refetch of the concert list (bypassing the
	 * 24h cache, which would otherwise hand back the cached value) and swap the
	 * fresh result in place — no spinner, no scroll reset, no document reload.
	 */
	public readonly revalidate = (): void => {
		void this.refreshInBackground({ force: true })
	}

	/**
	 * Re-derive the timetable in the background and swap it in place. With
	 * `force`, the concert list is refetched regardless of the cache's staleness;
	 * without it, the cached list is read (stale-while-revalidate). A failure
	 * leaves the screen as it is: these are the concerts it shows already.
	 */
	private async refreshInBackground(
		opts: { force?: boolean } = {},
	): Promise<void> {
		if (this.needsRegion || this.isLoading) return
		const signal = this.abortController?.signal
		try {
			const fresh = await this.loadTimetableEvents(signal, opts.force)
			if (signal?.aborted) return
			this.dateGroups = fresh
			this.loadError = null
			// Claim the render state so a cache reflection that has not run yet can
			// never overwrite this fresher result with the stale cache.
			this.freshGroupsLanded = true
			this.pendingCachedGroups = null
			this.hasSettled = true
			// Still false when the load before this one failed.
			this.timetableLoaded = true
			if (this.isAttached) this.showTickets()
			this.reportFirstShown()
			// Fast path: this background fetch is the authoritative list. Resolve any
			// pending `/timetable?concert=:id` deep-link now that fresh data has settled.
			this.resolvePendingDeepLink()
		} catch (err) {
			if ((err as Error).name === 'AbortError') return
			this.logger.warn('Timetable background refresh failed', { error: err })
		}
	}

	/**
	 * Reflect the cached timetable before the first render. `binding()` is a
	 * component-lifecycle hook that runs after the router's `loading()` and
	 * before this view's own bindings bind — `bound()` would be too late, since
	 * the highway's `date-groups` and `initial-anchor` bindings sit directly in
	 * this view and would hand it the empty, anchorless values first — so the
	 * highway builds its first window from the cache and around the remembered
	 * date.
	 */
	/**
	 * Whether quest tickets may show: to a signed-in fan or a guest who
	 * completed onboarding, on a loaded Timetable with no filter applied.
	 */
	private get offersTickets(): boolean {
		return (
			this.hasSettled &&
			!this.loadError &&
			!this.needsRegion &&
			(this.isAuthenticated || this.onboarding.isCompleted) &&
			this.filteredArtistIds.length === 0 &&
			this.filteredStatuses.length === 0 &&
			// The default view, as ListFollowed is asked for it.
			this.sentFrom === undefined
		)
	}

	private showTickets(): void {
		void this.quests.show({
			dates: this.offersTickets ? this.filteredDateGroups : null,
			hideAway: false,
			lineup: this.countLineup(),
		})
	}

	/** The lineup the Quests read, from the concerts already on the screen. */
	private countLineup(): LineupCounts {
		if (!this.isAuthenticated) return { lineupCount: 0, candidateCount: 0 }
		const { journeyMap } = this.journeyStore
		const hypes = new Map(
			[...this.followStore.follows].map(([id, follow]) => [id, follow.hype]),
		)
		const lineup = liveLineup(this.dateGroups, journeyMap, hypes)
		return {
			lineupCount: lineup.concerts.length + lineup.more,
			candidateCount: pickCandidates(this.dateGroups, journeyMap, hypes).length,
		}
	}

	@watch((vm: TimetableRoute) => vm.filteredDateGroups)
	protected onShownDatesChanged(): void {
		if (this.isAttached) this.showTickets()
	}

	@watch(
		(vm: TimetableRoute) =>
			`${vm.hasSettled}|${!vm.loadError}|${vm.isAuthenticated}|${vm.isOnboarding}`,
	)
	protected onTicketDueChanged(): void {
		if (!this.isAttached) return
		this.showTickets()
		if (this.hasSettled) void this.quests.refresh()
	}

	/** Something a Quest is read from changed while the screen is up. */
	@watch((vm: TimetableRoute) => vm.quests.factsKey)
	protected onQuestFactsChanged(): void {
		if (this.isAttached) void this.quests.place()
	}

	public binding(): void {
		this.timetableAnchor = this.concertService.timetableAnchor(
			this.timetableKey(),
		)
		this.reflectCachedGroups()
	}

	public attached(): void {
		this.isAttached = true
		// A merge that ended before this view was bound.
		const { mergesAtLoad } = this
		if (mergesAtLoad !== null && mergesAtLoad !== this.followStore.merges)
			this.onGuestFollowsMerged()

		// Revalidate the timetable's cached concert list when the installed PWA
		// returns to the foreground. Only the active route is registered, so the
		// resume signal never fans out to inactive routes' stores.
		this.resumeRevalidator.register(this.revalidate)

		// Contribute this route's contextual FAB launcher actions.
		this.registerMenuActions()

		this.quests.shareLineup = () => this.openShare()
		this.quests.includeDate = (dateKey) => this.highway?.includeDate(dateKey)
		this.quests.start()
		this.showTickets()
		if (this.hasSettled) void this.quests.refresh()

		// The celebration + completion-latch decisions are NO LONGER run here.
		// loading() now fires the fetch non-blocking, so attached() can run while
		// the timetable is still a spinner. The decisions are re-anchored to
		// observed data arrival via timetableLoadedChanged().
	}

	/**
	 * Re-anchor the data-ready side effects to observed data arrival. loadData()
	 * flips timetableLoaded true once a successful fetch settles AND isLoading has
	 * cleared, from BOTH arrival paths (loading()-driven and home-chosen),
	 * so the celebration never renders over a spinner and the completion latch
	 * never reads not-yet-loaded engagement data. Guarded so it only acts on the
	 * true edge and only when the timetable is genuinely real.
	 */
	protected timetableLoadedChanged(loaded: boolean): void {
		if (!loaded) return
		if (this.needsRegion || this.isLoading) return
		this.onTimetableReady()
	}

	/**
	 * The person chose a home area in the prompt: a saved home drops the cached
	 * follower lists (HomeChanged), so this load reads the lanes for it. The
	 * cards are built anew, so they enter their columns, and loadData() flips
	 * `timetableLoaded`, which runs the deferred celebration and completion
	 * decisions.
	 */
	@watch((vm: TimetableRoute) => vm.userStore.needsHome)
	protected onNeedsHomeChanged(needsHome: boolean): void {
		if (needsHome || !this.needsRegion) return
		this.needsRegion = false
		this.dateGroups = []
		void this.loadData()
	}

	/**
	 * Decisions that fire once the timetable is real (region set, data
	 * loaded), from either arrival path. The completion latch is evaluated AFTER
	 * the celebration decision (so maybeCelebrate observed isOnboarding === true)
	 * but is driven by the data-ready + engaged condition, not by whether the
	 * overlay actually rendered (see maybeCelebrate).
	 */
	private onTimetableReady(): void {
		// A sheet or the home-area prompt is still on screen: the prompt closes
		// only after its choice is saved, and the timetable loads behind it. A
		// celebration that opened now would be over when the fan sees the screen,
		// so both decisions wait for the screen to clear (they stay together: the
		// latch must still come after the celebration decision).
		if (this.isScreenCovered) {
			this.waitForScreen()
			return
		}
		this.maybeCelebrate()
		this.maybeFinishOnboarding()
	}

	private get isScreenCovered(): boolean {
		return this.sheets.openCount > 0 || this.prompts.isHomeAreaPromptOpen
	}

	private waitForScreen(): void {
		if (this.stopWaitingForScreen) return
		const retry = (): void => {
			if (this.isScreenCovered) return
			this.stopWaiting()
			if (!this.timetableLoaded || this.needsRegion || this.isLoading) return
			this.onTimetableReady()
		}
		const stopSheets = this.sheets.onChange(retry)
		const stopPrompts = this.prompts.onChange(retry)
		this.stopWaitingForScreen = () => {
			stopSheets()
			stopPrompts()
		}
	}

	private stopWaiting(): void {
		this.stopWaitingForScreen?.()
		this.stopWaitingForScreen = null
	}

	/**
	 * Show the celebration overlay once the timetable is real (region set, data
	 * loaded), at most once: the light tier on a guest's first timetable
	 * arrival. A fan who has just signed up gets none.
	 */
	private maybeCelebrate(): void {
		// Open until its fade has ended, after the screen has let it go.
		if (this.showCelebration || this.prompts.isCelebrationOpen) return
		if (this.needsRegion) return
		if (this.authService.isAuthenticated) return

		// The celebration is the onboarding creation payoff: only fire while the guest
		// is still in the onboarding flow (genuine first timetable arrival), not
		// for a completed guest revisiting the timetable.
		if (!this.onboarding.isOnboarding) return
		if (this.storage.getItem(StorageKeys.celebrationShown) === '1') return
		// Celebrate only what the fan can see: with no follow the guest empty
		// state guides, and with follows but no concert the generic empty state
		// does. The completion latch keeps its own condition (≥1 follow).
		const artists = this.followStore.followedCount
		const concerts = this.countLoadedConcerts()
		if (artists < 1 || concerts < 1) return
		this.celebrationMessage = this.i18n.tr('timetable.celebration.complete')
		this.celebrationSubMessage = this.i18n.tr('timetable.celebration.found', {
			artists,
			concerts,
		})
		this.celebrationHint = this.i18n.tr('timetable.celebration.tapToView')
		this.showCelebration = true
	}

	/** Distinct concerts across every lane of the loaded date groups. */
	private countLoadedConcerts(): number {
		const ids = new Set<string>()
		for (const group of this.dateGroups) {
			for (const concert of [...group.home, ...group.nearby, ...group.away]) {
				ids.add(concert.id)
			}
		}
		return ids.size
	}

	/**
	 * Completion latch (B1): mark onboarding finished on the guest's first
	 * MEANINGFUL timetable arrival — the timetable is real (region set, data
	 * loaded) AND the guest has actually engaged (`followedCount >= 1`).
	 *
	 * Driven purely by the data-ready + engaged condition, NOT by whether the
	 * celebration overlay rendered: a guest with `celebrationShown === '1'` (so
	 * the light celebration is suppressed) must still latch. A zero-follow arrival
	 * (deep-link to the empty-state timetable) must NOT latch, so the discovery
	 * header progress and page-help auto-open still apply until the guest follows an
	 * artist. `finish()` is idempotent and one-way.
	 */
	private maybeFinishOnboarding(): void {
		if (this.needsRegion) return
		if (!this.onboarding.isOnboarding) return
		if (this.followStore.followedCount < 1) return
		this.onboarding.finish()
	}

	/**
	 * Persist the "celebration already seen" flag only once the overlay actually
	 * opens. Burning the flag inside maybeCelebrate() would mean a suppressed
	 * overlay (never rendered) consumes the one-shot and the celebration never
	 * appears again.
	 */
	public onCelebrationOpened(): void {
		this.storage.setItem(StorageKeys.celebrationShown, '1')
	}

	/** The fan tapped the celebration away; it fades as it goes. */
	public onCelebrationTapped(): void {
		this.showCelebration = false
	}

	public onEventSelected(event: CustomEvent<{ event: Concert }>): void {
		// A first-party concert opens its public concert page instead of the
		// sheet. Leaving the route saves the timetable anchor (unloading), so
		// the back control returns to the date the fan left.
		if (event.detail.event.isFirstParty) {
			void this.openConcertPage(event.detail.event)
			return
		}
		// Tag the source as the timetable so concert.detail.viewed events from
		// the timetable concert list are attributable to that surface in PostHog.
		// The timetable shows followed artists only, so no follow action.
		this.detailSheet?.open(event.detail.event, 'timetable', false)
	}

	private async openConcertPage(
		concert: Concert,
		historyStrategy: 'push' | 'replace' = 'push',
	): Promise<void> {
		await this.router.load(`/concerts/${concert.id}`, { historyStrategy })
	}

	/**
	 * Remember where the fan left the timetable. `unloading` is the route
	 * lifecycle's "save state" hook and runs while the view is still in the DOM,
	 * so the scroll container can still be read — by `detaching()` the position is
	 * already gone. Navigation-scoped, which is exactly the lifetime this memory
	 * needs: it should survive a trip to another tab, not a reload.
	 */
	public unloading(): void {
		if (this.highway) {
			this.concertService.saveTimetableAnchor(
				this.timetableKey(),
				this.highway.scrollAnchor,
			)
		}
	}

	public detaching(): void {
		this.isAttached = false
		// Drop any cache reflection that never ran, so it cannot write into a
		// torn-down route (mirrors the abortController discipline below).
		this.pendingCachedGroups = null
		this.resumeRevalidator.unregister(this.revalidate)
		// Remove this route's FAB actions so they never linger after navigation.
		this.fabDisposer?.()
		this.fabDisposer = null
		this.abortController?.abort()
		this.abortController = null
		this.quests.stop()
		this.stopWaiting()
	}
}

/** Structural equality for two calendar dates (year/month/day). */
function sameCalendarDate(a: CalendarDate, b: CalendarDate): boolean {
	return a.year === b.year && a.month === b.month && a.day === b.day
}

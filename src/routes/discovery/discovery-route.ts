import { I18N } from '@aurelia/i18n'
import type { Params, RouteNode } from '@aurelia/router'
import {
	type IDisposable,
	IEventAggregator,
	ILogger,
	observable,
	resolve,
	watch,
} from 'aurelia'

import { Snack } from '../../../shared/ui/snack-bar/snack'
import { IHistory } from '../../adapter/browser/history'
import {
	type DiscoveryView,
	loadDiscoveryView,
	saveDiscoveryView,
} from '../../adapter/storage/discovery-view-storage'
import {
	loadDiscoveryViewSwapped,
	saveDiscoveryViewSwapped,
} from '../../adapter/storage/guide-storage'
import type {
	ArtistBubbles,
	FieldMeasured,
} from '../../components/artist-bubbles/artist-bubbles'
import { ENTRANCE_TOTAL_MS } from '../../components/artist-bubbles/bubble-entrance'
import { preloadPhysics } from '../../components/artist-bubbles/bubble-physics'
import type { RevealMark } from '../../components/artist-bubbles/reveal-marks'
import {
	type DiscoveryConcerts,
	DiscoveryConcertsVisit,
} from '../../components/discovery-concerts/discovery-concerts'
import type { PageHelp } from '../../components/page-help/page-help'
import type { Artist } from '../../entities/artist'
import {
	Events,
	IAnalyticsService,
} from '../../lib/analytics/analytics-service'
import {
	helpAction,
	IActionMenuService,
	type MenuAction,
} from '../../services/action-menu-service'
import { IArtistBubbleStore } from '../../services/artist-bubble-store'
import { IArtistStore } from '../../services/artist-store'
import { IAuthService } from '../../services/auth-service'
import { IConcertStore } from '../../services/concert-store'
import {
	ArtistFollowedAfterUpgrade,
	FollowLimitReached,
	reportFollowRefusal,
} from '../../services/follow-refusal'
import { IFollowStore } from '../../services/follow-store'
import { IGuideService } from '../../services/guide-service'
import { IOnboardingService } from '../../services/onboarding-service'
import { IPageHeaderSlot } from '../../services/page-header-slot'
import { IResumeRevalidator } from '../../services/resume-revalidator'
import { IStartUpGate } from '../../services/start-up-gate'
import { ITimetableReadinessService } from '../../services/timetable-readiness-service'
import { IUserStore } from '../../services/user-store'
import { IViewTransitionService } from '../../services/view-transition-service'
import { isTooManyRequests } from '../../util/too-many-requests'
import type { NamesakeSheet } from './namesake-sheet'
import { detectRevealEntry, RevealTiming } from './reveal-timing'
import { SearchController } from './search-controller'

export class DiscoveryRoute {
	private readonly artistClient = resolve(IArtistStore)
	public readonly bubbleStore = resolve(IArtistBubbleStore)
	private readonly followStore = resolve(IFollowStore)
	private readonly onboarding = resolve(IOnboardingService)
	private readonly ea = resolve(IEventAggregator)
	private readonly concertService = resolve(IConcertStore)
	private readonly timetableReadiness = resolve(ITimetableReadinessService)
	private readonly analytics = resolve(IAnalyticsService)
	private readonly resumeRevalidator = resolve(IResumeRevalidator)
	public readonly actionMenu = resolve(IActionMenuService)
	private readonly history = resolve(IHistory)
	private readonly authService = resolve(IAuthService)
	private readonly userStore = resolve(IUserStore)
	private readonly guide = resolve(IGuideService)
	private readonly transitions = resolve(IViewTransitionService)
	private readonly startUp = resolve(IStartUpGate)
	/** Where the onboarding progress goes: the page header, before the bell. */
	public readonly headerSlot = resolve(IPageHeaderSlot)
	private readonly logger = resolve(ILogger).scopeTo('DiscoveryRoute')
	public readonly i18n = resolve(I18N)

	public artistBubbles!: ArtistBubbles

	/**
	 * The view on screen: the artist bubbles or the Concerts view. Chosen in
	 * loading() from the address, the device's last choice and onboarding; the
	 * swap tile switches it (see switchView).
	 */
	@observable public view: DiscoveryView = 'artists'

	/**
	 * The Concerts view's area, date range and results for this visit, so
	 * switching to the bubbles and back finds them unchanged. A new visit (a new
	 * route instance) starts from the filter kept on the device.
	 */
	public readonly concertsVisit = new DiscoveryConcertsVisit()
	/** The Concerts view while it is shown; its filters open from the launcher. */
	public discoveryConcerts: DiscoveryConcerts | undefined

	/** True while a swap's View Transition runs (names the layout for it). */
	public revealing = false

	/**
	 * Whether the swap tile and the Concerts view are offered: to a signed-in
	 * fan only. A guest follows artists first, and the Concerts view's follow
	 * and ticket actions need an account.
	 */
	public get isAuthenticated(): boolean {
		return this.authService.isAuthenticated
	}

	/**
	 * Whether the swap tile shows beside the orb (a signed-in fan's only). The
	 * bubble field keeps its floor band free for the tile from the same value,
	 * so the two cannot drift apart.
	 */
	public get showsSwapTile(): boolean {
		return this.isAuthenticated
	}

	/**
	 * Whether the bubble field is shown for the first time on this visit, so the
	 * canvas lets it bleed in (see `ArtistBubbles.firstDisplay`).
	 */
	public firstFieldDisplay = false

	/** The bubble field has drawn its first artist name on this visit. */
	private firstNameShown = false

	/** Help sheet ref; its trigger lives in the FAB launcher. */
	public pageHelp: PageHelp | undefined
	/** The sheet that asks which namesake a fan means. */
	public namesakeSheet: NamesakeSheet | undefined
	/** Disposer for this route's contributed FAB actions. */
	private fabDisposer: (() => void) | null = null

	private abortController = new AbortController()
	private followedAfterUpgrade: IDisposable | null = null
	/** Whether this visit already reported the timetable as ready. */
	private readyReported = false
	// Cold-load reveal timing of this visit; null on a re-entry, once sent,
	// once the bubble field was paused, and after leaving the route.
	private revealTiming: RevealTiming | null = null
	// Held while the cold visit's reveal runs (StartUpGate).
	private releaseStartUp: (() => void) | null = null
	// When the first ghost was drawn, and the timer that ends the hold after the entrance.
	private ghostsAt = 0
	private entranceTimer: ReturnType<typeof setTimeout> | undefined

	// Controllers
	public readonly search = new SearchController(
		this.artistClient,
		this.ea,
		this.i18n,
		{
			onEnterSearchMode: () => this.pauseField(),
			onExitSearchMode: () => this.artistBubbles?.resume(),
			onSearchCompleted: ({ queryLength, resultCount }) => {
				this.analytics.capture(Events.ArtistSearch, {
					query_length: queryLength,
					result_count: resultCount,
				})
			},
		},
		resolve(ILogger).scopeTo('SearchController'),
	)

	/** A reset is loading the top artists; a second one waits for it. */
	public resetting = false

	public get followedIds(): ReadonlySet<string> {
		return this.followStore.followedIds
	}

	public get isOnboarding(): boolean {
		return this.onboarding.isOnboarding
	}

	public get followedCount(): number {
		return this.followStore.followedCount
	}

	public get artistsWithConcertsCount(): number {
		return this.concertService.artistsWithConcertsCount
	}

	/** Ready leads to the Tier view: a friend from a shared tier list. */
	public get tierStory(): boolean {
		return this.onboarding.followsTierStory
	}

	public onTierNext(): void {
		this.analytics.capture(Events.MyArtistsViewChanged, {
			view: 'tier',
			source: 'onboarding',
		})
	}

	/** How close the onboarding timetable is to ready, from 0 to 1. */
	public get readiness(): number {
		return this.timetableReadiness.readiness
	}

	/**
	 * Report once per visit the moment the onboarding progress is shown as
	 * the link to the Timetable, with the counts that made it ready. The
	 * progress is hidden in search mode, so a follow from search results
	 * reports when the search closes. The link is placed only once the
	 * header's slot exists (the template's `headerSlot.element` condition),
	 * so it is reported only then.
	 */
	@watch(
		(vm: DiscoveryRoute) =>
			vm.showProgress && vm.headerSlot.element != null && vm.readiness >= 1,
	)
	protected onTimetableReadyChanged(ready: boolean): void {
		if (!ready || this.readyReported) return
		this.readyReported = true
		this.analytics.capture(Events.OnboardingTimetableReady, {
			followed_count: this.followedCount,
			artists_with_concerts_count: this.artistsWithConcertsCount,
		})
	}

	/**
	 * The onboarding progress shows in the page header while onboarding, on
	 * the artist bubbles outside search mode.
	 */
	public get showProgress(): boolean {
		return (
			this.isOnboarding && !this.search.isSearchMode && this.view === 'artists'
		)
	}

	public get srStatusText(): string {
		const parts: string[] = []
		if (this.search.isSearchMode) {
			// No count until there is one to tell: "0 search results" while a
			// search is pending or after it failed would say nothing was found.
			if (
				this.search.searchResults.length > 0 ||
				this.search.phase === 'answered'
			) {
				parts.push(
					this.i18n.tr('discovery.srSearchResults', {
						count: this.search.searchResults.length,
					}),
				)
			}
		} else {
			parts.push(
				this.i18n.tr('discovery.srArtistsAvailable', {
					count: this.bubbleStore.shownArtistCount,
				}),
			)
		}
		parts.push(
			this.i18n.tr('discovery.srFollowed', { count: this.followedCount }),
		)
		return parts.join('. ')
	}

	/**
	 * A guest gets the artist bubbles whatever the address says: a link to the
	 * Concerts view (`/discovery?view=concerts`) is sent to `/discovery`, so
	 * the address never names a view the guest is not shown. Discovery is open
	 * to guests, so the auth hook does not wait for the session: this waits for
	 * it, so that a signed-in fan who reopens the app here is not taken for a
	 * guest, and `loading()` reads a settled sign-in state.
	 */
	public async canLoad(
		_params?: Params,
		next?: RouteNode,
	): Promise<boolean | string> {
		await this.authService.ready
		if (!this.isAuthenticated && next?.queryParams.get('view') === 'concerts') {
			return 'discovery'
		}
		return true
	}

	public loading(_params?: Params, next?: RouteNode): void {
		this.logger.info('Loading discovery page')
		// `view=concerts` in the address wins at any onboarding state; otherwise
		// the device's last choice, except while onboarding, which always starts
		// on the bubbles.
		// A guest always gets the bubbles, whatever the address says.
		const asked = next?.queryParams.get('view') === 'concerts'
		this.view = !this.isAuthenticated
			? 'artists'
			: asked
				? 'concerts'
				: this.isOnboarding
					? 'artists'
					: loadDiscoveryView()
		const openedAt = performance.now()
		const entry = detectRevealEntry()
		// Fetch the physics engine while the route is composed; the canvas cannot
		// draw even ghost bubbles before it loads. A failure surfaces at init.
		preloadPhysics().catch(() => undefined)

		// Per-visit reset (re-detect country); the field owner keeps its cached
		// field across the route churn.
		this.bubbleStore.enterRoute()

		// Prepare the instant paint: the field owner is an app-singleton that holds
		// the in-session field across route churn, so a re-entry re-applies
		// invariants to its persisted field (dropping artists followed while away)
		// and a cold visit shows ghost placeholders. The background refresh then
		// preserves the in-session field (non-destructive delta) rather than
		// re-rolling it, unless it has gone stale.
		const cold = this.bubbleStore.prepareEntry()
		this.firstFieldDisplay = cold
		// A page load is measured from the document's start, an in-app entry from
		// this hook. Only a cold visit (no cached field, so ghosts were prepared)
		// reports its reveal, even when the artists arrive before a ghost is drawn,
		// and only while the field is shown: a paused field draws no frame, so the
		// paused time would count as time to reveal.
		this.revealTiming =
			cold && this.bubblesShown && !document.hidden
				? new RevealTiming(entry, entry === 'page_load' ? 0 : openedAt)
				: null
		// The entrance is on its frame budget: other work waits for the reveal.
		this.releaseStartUp?.()
		this.releaseStartUp = this.revealTiming
			? this.startUp.hold(REVEAL_HOLD_MS)
			: null
		void this.refreshField()
		// Read the plan ahead, so a bubble tap can check the limit at once.
		void this.followStore.atLimit()

		// The onboarding progress counts the follows with a concert, and a page
		// load forgets the lookups: make them again. Nothing else reads them, so a
		// guest past onboarding gets no lookup (and no notice of its result).
		if (this.isOnboarding) {
			for (const f of this.followStore.guestFollows) {
				void this.searchConcertsForArtist(f.artist.id, f.artist.name)
			}
		}
	}

	/**
	 * Kick off the background field refresh on route entry. Returns a Promise so
	 * production fires it non-blocking (`void`) while tests await it
	 * deterministically. Waits for the fan's follows first (usually already
	 * loaded at boot by `FollowPrefetchTask`), so a fan who opens Discovery
	 * directly gets seed-similar bubbles without their followed artists. Then
	 * delegates to the field owner, which reuses the fresh in-session field with
	 * a non-destructive delta (or reloads when stale). A failure that leaves no
	 * artist to show puts the page error in the field's place
	 * (`bubbleStore.loadFailed`); with artists still shown, a Snack tells it.
	 */
	public async refreshField(): Promise<void> {
		try {
			await this.followStore.ensureLoaded()
		} catch (err) {
			// Without follows the field falls back to top artists; still load it.
			this.logger.warn('Failed to load follows for the discovery field', {
				error: err,
			})
		}
		if (this.abortController.signal.aborted) return
		try {
			await this.bubbleStore.reenter()
		} catch (err) {
			this.logger.error('Failed to refresh discovery field', err)
			// No field will be drawn: nothing is left to protect.
			this.endReveal()
			if (this.abortController.signal.aborted) return
			if (this.bubbleStore.loadFailed) return
			this.ea.publish(new Snack(this.i18n.tr('discovery.loadFailed'), 'error'))
		}
	}

	/** The page error's retry: the ghosts show again while the field loads. */
	public retryField(): Promise<void> {
		this.bubbleStore.prepareEntry()
		return this.refreshField()
	}

	public attached(): void {
		document.addEventListener('visibilitychange', this.onVisibilityChange)
		// Opened on the Concerts view: the bubbles are not shown, so they do
		// not run, and the address names the view.
		if (this.view === 'concerts') {
			this.pauseField()
			this.writeViewAddress()
		}
		this.resumeRevalidator.register(this.revalidate)
		this.refreshMenuActions()
		// The follow-limit sheet followed the tapped artist after the fan paid
		// for a bigger plan: take its bubble out and look up its concerts, as a
		// follow made here does.
		this.followedAfterUpgrade = this.ea.subscribe(
			ArtistFollowedAfterUpgrade,
			({ artist }) => {
				this.bubbleStore.remove(artist.id)
				void this.searchConcertsForArtist(artist.id, artist.name)
			},
		)
	}

	/**
	 * This route's launcher actions for the view on screen: the Concerts view
	 * filter (closest to the FAB) and help, or help alone on the bubbles. A
	 * re-register replaces the previous set, so a view switch never leaves a
	 * stale or duplicated item.
	 */
	private refreshMenuActions(): void {
		const actions: MenuAction[] = []
		if (this.view === 'concerts') {
			actions.push({
				id: 'filter',
				labelKey: 'actionMenu.concertsFilter',
				icon: 'filter',
				kind: 'command',
				isOn: () => this.concertsVisit.isFiltered(this.userStore.currentHome),
				invoke: () => this.discoveryConcerts?.openFilters(),
			})
		}
		actions.push(helpAction(() => this.pageHelp?.open()))
		this.fabDisposer?.()
		this.fabDisposer = this.actionMenu.register(this, actions)
	}

	public detaching(): void {
		this.guide.dismiss('discovery.follow', 'route_leave')
		this.guide.dismiss('discovery.swap', 'route_leave')
		this.endReveal()
		this.abortController.abort()
		document.removeEventListener('visibilitychange', this.onVisibilityChange)
		this.resumeRevalidator.unregister(this.revalidate)
		this.fabDisposer?.()
		this.fabDisposer = null
		this.followedAfterUpgrade?.dispose()
		this.followedAfterUpgrade = null
		this.search.dispose()
	}

	/**
	 * On PWA resume, refresh the cached top-artist pool the user is actually
	 * looking at (whatever country/tag/limit was last requested) in the background,
	 * so the next bubble load / route re-entry uses fresh data. The visible physics
	 * field is intentionally NOT reloaded in place — that fights the canvas
	 * lifecycle and would rearrange bubbles under the user; warming the cache is the
	 * non-destructive equivalent for this route.
	 */
	public readonly revalidate = (): void => {
		void this.artistClient.revalidateLastTop().catch((err) => {
			this.logger.warn('Top-artist revalidation failed', { error: err })
		})
	}

	private readonly onVisibilityChange = (): void => {
		if (document.hidden) {
			this.pauseField()
		} else if (this.bubblesShown) {
			this.artistBubbles?.resume()
		}
	}

	/**
	 * Pause the bubble field. A paused field draws no frame, so the visit's
	 * reveal timing is dropped: the paused time would count as time to reveal.
	 */
	private pauseField(): void {
		this.endReveal()
		this.artistBubbles?.pause()
	}

	/**
	 * Every name is shown, but the bubbles go on fading and settling until the
	 * last one has finished: the work stays held until then (discovery spec
	 * "Frame budget holds" covers the whole entrance).
	 */
	private endRevealAfterEntrance(): void {
		this.revealTiming = null
		const left = this.ghostsAt + ENTRANCE_TOTAL_MS - performance.now()
		if (left <= 0) {
			this.endReveal()
			return
		}
		this.entranceTimer = setTimeout(() => this.endReveal(), left)
	}

	/** The reveal of this visit is over, or no longer measured: let the held work go. */
	private endReveal(): void {
		this.revealTiming = null
		clearTimeout(this.entranceTimer)
		this.releaseStartUp?.()
		this.releaseStartUp = null
	}

	/** Whether the bubble field is on screen: the bubbles, outside search. */
	private get bubblesShown(): boolean {
		return this.view === 'artists' && !this.search.isSearchMode
	}

	// --- Swap between the artist bubbles and the Concerts view ---

	/**
	 * The swap tile was tapped. The view turns over like a card, the same half
	 * turn as the tile's arrows, inside a View Transition; under reduced motion
	 * a global rule replaces the turn with a short fade (global.css).
	 */
	public switchView(): void {
		// A tap while a swap is still revealing is ignored: a second View
		// Transition would skip the first, whose cleanup would then clear the
		// flags the second one still needs.
		if (this.revealing) return
		this.guide.acted('discovery.swap')
		saveDiscoveryViewSwapped()
		const next: DiscoveryView =
			this.view === 'concerts' ? 'artists' : 'concerts'
		// Name the layout before the old snapshot is taken, so the old and new
		// views pair up and turn over; the page chrome swaps without a
		// cross-fade.
		void this.transitions.run(() => this.applyView(next), {
			set: () => {
				this.revealing = true
			},
			clear: () => {
				this.revealing = false
			},
		})
	}

	/**
	 * The Concerts view hides the bubble field, so the simulation pauses on
	 * the way in, and resumes on the way out unless search mode is on or the
	 * document is hidden.
	 */
	protected viewChanged(view: DiscoveryView): void {
		// Before attach the launcher is seeded by attached().
		if (this.fabDisposer) this.refreshMenuActions()
		if (view === 'concerts') {
			// Switching to the Concerts view ends the visit's frame measurement.
			this.artistBubbles?.endFrameMeasurement()
			this.pauseField()
			this.guide.dismiss('discovery.follow', 'route_leave')
		} else if (this.bubblesShown && !document.hidden) {
			this.artistBubbles?.resume()
			this.requestFieldMoment()
		}
	}

	/**
	 * The guide moment of the artist bubbles, once a name shows in the field:
	 * the bubble field's for a fan who follows no artist; the swap tile's for a
	 * signed-in fan whose onboarding is complete, who follows an artist and has
	 * never switched the view on this device.
	 */
	private requestFieldMoment(): void {
		if (!this.firstNameShown || !this.bubblesShown) return
		if (this.followedCount === 0) {
			this.guide.request('discovery.follow')
		} else if (
			this.isAuthenticated &&
			this.onboarding.isCompleted &&
			!loadDiscoveryViewSwapped()
		) {
			this.guide.request('discovery.swap')
		}
	}

	/**
	 * A switch rewrites the address in place (no history entry, so Back leaves
	 * Discovery as before) and is remembered on the device for the next visit.
	 */
	private applyView(view: DiscoveryView): void {
		this.view = view
		this.writeViewAddress()
		saveDiscoveryView(view)
	}

	private writeViewAddress(): void {
		this.history.replaceState(
			null,
			'',
			this.view === 'concerts' ? '/discovery?view=concerts' : '/discovery',
		)
	}

	// --- Template event handlers ---

	public clearSearch(): void {
		this.search.clearSearch()
	}

	/**
	 * Reset the bubble field to the top artists for the fan's country,
	 * dropping the accumulated similar-artist bubbles. One reset at a time.
	 */
	public async onReset(): Promise<void> {
		if (this.resetting) return
		this.logger.info('Resetting discovery bubbles to top artists')

		this.resetting = true
		try {
			await this.bubbleStore.reset()
		} catch (err) {
			this.logger.error('Failed to reset discovery bubbles', err)
			this.ea.publish(new Snack(this.i18n.tr('discovery.resetFailed'), 'error'))
		} finally {
			this.resetting = false
		}
	}

	public async onArtistSelected(
		event: CustomEvent<{
			artist: Artist
			position: { x: number; y: number }
		}>,
	): Promise<void> {
		const { artist, position } = event.detail
		const artistId = artist.id
		// Already followed: nothing changes. The cancel keeps the bubble in the
		// field and stops the canvas from absorbing it and asking for similar
		// artists, as for the follow limit below.
		if (this.followedIds.has(artistId)) {
			event.preventDefault()
			return
		}
		this.guide.acted('discovery.follow')
		this.logger.info('Artist selected from bubbles', {
			artist: artist.name,
		})

		// At the plan's limit the bubble stays where it is and the sheet opens.
		// Checked at once, so the follow still shows at once below it, and so
		// the cancel reaches the field before it takes the bubble out.
		if (this.followStore.isAtLimit()) {
			event.preventDefault()
			this.ea.publish(new FollowLimitReached(artist))
			return
		}

		// Optimistic UI: remove from the field (reconcile fades the body out).
		this.bubbleStore.remove(artistId)

		try {
			const outcome = await this.followStore.follow(artist)
			if (outcome === 'superseded') return
		} catch (err) {
			// Rollback: re-add at the tap position (reconcile pops it back in).
			this.bubbleStore.restore(artist, position)
			if (!reportFollowRefusal(err, artist, this.ea, this.i18n)) {
				this.publishFollowFailed(artist)
			}
			return
		}
		if (this.abortController.signal.aborted) return

		void this.searchConcertsForArtist(artistId, artist.name)
	}

	/**
	 * The canvas measured the bubble field: the field owner learns how many
	 * members it shows.
	 */
	public onFieldMeasured(event: CustomEvent<FieldMeasured>): void {
		this.bubbleStore.setDisplayCount(event.detail.displayCount)
	}

	/**
	 * A cold-load reveal milestone drawn by the canvas. Once all three have
	 * fired, send one reveal-timing event for this visit.
	 */
	public onRevealMark(
		event: CustomEvent<{ mark: RevealMark; time: number }>,
	): void {
		if (event.detail.mark === 'ghosts') this.ghostsAt = event.detail.time
		if (event.detail.mark === 'first-name') {
			this.firstNameShown = true
			this.requestFieldMoment()
		}
		const timings = this.revealTiming?.record(
			event.detail.mark,
			event.detail.time,
		)
		if (!timings) return
		this.endRevealAfterEntrance()
		const load = this.bubbleStore.lastInitialLoad
		if (!load) return
		this.analytics.capture(Events.DiscoveryReveal, {
			...timings,
			path: load.path,
			seed_count: load.seedCount,
		})
	}

	public async onNeedMoreBubbles(
		event: CustomEvent<{
			artistId: string
			artistName: string
			position: { x: number; y: number }
		}>,
	): Promise<void> {
		const { artistId, artistName, position } = event.detail
		try {
			const spawned = await this.bubbleStore.loadSimilar(artistId, position)
			if (!spawned) {
				this.ea.publish(
					new Snack(
						this.i18n.tr('discovery.similarArtistsUnavailable', {
							name: artistName,
						}),
						'info',
					),
				)
			}
		} catch (err) {
			this.logger.warn('Failed to load similar artists', err)
			this.ea.publish(
				new Snack(
					isTooManyRequests(err)
						? this.i18n.tr('common.tooMany')
						: this.i18n.tr('discovery.similarArtistsError', {
								name: artistName,
							}),
					'warning',
				),
			)
		}
	}

	public async onFollowFromSearch(result: Artist): Promise<void> {
		if (this.followedIds.has(result.id)) return
		const artist =
			result.mbidStatus === 'ambiguous'
				? await this.chooseNamesake(result)
				: result
		if (!artist) return
		const artistId = artist.id
		if (this.followedIds.has(artistId)) return
		this.guide.acted('discovery.follow')

		this.logger.info('Following artist from search', {
			artist: artist.name,
		})

		try {
			const outcome = await this.followStore.follow(artist)
			if (outcome === 'superseded') return
		} catch (err) {
			// The store rolled the follow back; stay in search mode so the fan
			// can try again from the same results.
			if (!reportFollowRefusal(err, artist, this.ea, this.i18n)) {
				this.publishFollowFailed(artist)
			}
			return
		}
		if (this.abortController.signal.aborted) return

		// Transition to bubble view and play absorption animation
		this.search.clearSearch()

		// Remove from the field so the reconcile fades out any existing physics
		// bubble for this artist; the absorb animation is a transient flourish.
		this.bubbleStore.remove(artistId)

		this.artistBubbles.spawnAndAbsorbAfterSearch(artist)

		void this.searchConcertsForArtist(artistId, artist.name)
	}

	/**
	 * Asks which of an Ambiguous search result's recorded namesakes the fan
	 * means and returns the artist that namesake is registered as, or null
	 * when the fan closes the sheet. With one namesake recorded nothing is
	 * asked. When reading the namesakes or the choice fails, or none is
	 * recorded (the server offers such an artist in no search, so it changed
	 * since), it says the follow failed and returns null: nothing is followed.
	 */
	private async chooseNamesake(result: Artist): Promise<Artist | null> {
		try {
			const namesakes = await this.artistClient.listNamesakes(result.id)
			if (namesakes.length === 0) {
				throw new Error('no namesake is recorded for the artist')
			}
			const chosen =
				namesakes.length === 1
					? namesakes[0]
					: await this.namesakeSheet?.ask(result.name, namesakes)
			if (!chosen) return null
			return await this.artistClient.chooseNamesake(result.id, chosen.mbid)
		} catch (err) {
			this.logger.warn('Choosing a namesake failed', {
				artistId: result.id,
				error: err,
			})
			this.publishFollowFailed(result)
			return null
		}
	}

	private publishFollowFailed(artist: Artist): void {
		this.ea.publish(
			new Snack(
				this.i18n.tr('discovery.followFailed', { name: artist.name }),
				'error',
			),
		)
	}

	/**
	 * Look up the catalog's concerts for an artist. Updates artistsWithConcerts
	 * (which moves the onboarding progress) and shows a snack notification
	 * if concerts are found. Errors are logged but do not propagate — the
	 * follow operation remains successful regardless.
	 */
	private async searchConcertsForArtist(
		artistId: string,
		artistName: string,
	): Promise<void> {
		if (!(await this.timetableReadiness.lookUp(artistId))) return
		if (this.abortController.signal.aborted) return
		this.ea.publish(
			new Snack(
				this.i18n.tr('discovery.hasUpcomingEvents', { name: artistName }),
			),
		)
	}
}
/**
 * How long a cold reveal holds the other screens' imports at most (StartUpGate):
 * the reveal normally ends within a few seconds of the page loading.
 */
const REVEAL_HOLD_MS = 10_000

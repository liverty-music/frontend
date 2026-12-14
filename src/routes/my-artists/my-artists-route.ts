import { I18N } from '@aurelia/i18n'
import { IRouter, type Params, type RouteNode } from '@aurelia/router'
import {
	IEventAggregator,
	ILogger,
	observable,
	resolve,
	runTasks,
	watch,
} from 'aurelia'
import { Snack, type SnackHandle } from '../../../shared/ui/snack-bar/snack'
import { IHistory } from '../../adapter/browser/history'
import {
	loadMyArtistsView,
	type MyArtistsView,
	saveMyArtistsView,
} from '../../adapter/storage/my-artists-view-storage'
import {
	loadHypeSnackSeen,
	saveHypeSnackSeen,
} from '../../adapter/storage/onboarding-storage'
import {
	loadTierExcluded,
	saveTierExcluded,
} from '../../adapter/storage/tier-excluded-storage'
import { artistColor, artistHue } from '../../adapter/view/artist-color'
import { HYPE_TIERS, hypeReachWords } from '../../adapter/view/hype-display'
import type { PageHelp } from '../../components/page-help/page-help'
import { LazySharePreview } from '../../components/share-preview/lazy-share-preview'
import type { SharePreview } from '../../components/share-preview/share-preview'
import {
	DEFAULT_HYPE,
	type FollowedArtist,
	type Hype,
} from '../../entities/follow'
import { type FollowPlanTier, tierSpec } from '../../entities/follow-plan'
import {
	Events,
	IAnalyticsService,
} from '../../lib/analytics/analytics-service'
import { shareAddress } from '../../lib/share/share-address'
import { pathOf } from '../../route-specs'
import {
	helpAction,
	IActionMenuService,
	type MenuAction,
} from '../../services/action-menu-service'
import type { MyArtistsViewChangedProps } from '../../services/analytics-events'
import { IAuthService } from '../../services/auth-service'
import { IDockSlot } from '../../services/dock-slot'
import { IErrorBoundaryService } from '../../services/error-boundary-service'
import { IFollowPlanStore } from '../../services/follow-plan-store'
import { IFollowStore } from '../../services/follow-store'
import { IGuideService } from '../../services/guide-service'
import { IHomeAreaPromptService } from '../../services/home-area-prompt-service'
import { INotificationPromptService } from '../../services/notification-prompt-service'
import { IOnboardingService } from '../../services/onboarding-service'
import { IPageHeaderSlot } from '../../services/page-header-slot'
import { IUserStore } from '../../services/user-store'
import { currentLanguage } from '../../util/change-locale'
import { inListTransition } from '../../util/list-transition'
import { groupByTierRow, type TierRowKey } from './tier-view/tier-rows'

export interface MyArtist extends FollowedArtist {
	color: string
}

export class MyArtistsRoute {
	public artists: MyArtist[] = []
	public isLoading = true

	public showSignupBanner = false

	// Edit-mode state: toggles per-row remove controls. @observable so
	// `editingChanged` hides the launcher while editing (exit is via the in-list
	// Done bar).
	@observable public editing = false

	/** The view on screen: the list with the 🔥 dots, or the Tier view. */
	@observable public view: MyArtistsView = 'list'
	/** True while a swap's View Transition runs (names the layout for it). */
	public revealing = false
	/** The ids of the artists the fan keeps off the tier list image. */
	public excludedIds: string[] = []
	/** What a screen reader hears after a move in the Tier view. */
	public tierAnnouncement = ''
	/**
	 * The Tier view's component, fetched when My Artists opens: the route is
	 * part of the start-up download and the view need not be.
	 */
	public tierViewComponent: unknown = null
	private tierViewLoad: Promise<boolean> | null = null
	private left = false

	// Hype state tracking
	private prevHypes = new Map<string, Hype>()

	// Undo state
	private undoArtist: MyArtist | null = null
	private undoIndex = -1
	private undoHandle: SnackHandle | null = null

	private readonly logger = resolve(ILogger).scopeTo('MyArtistsRoute')
	private readonly errorBoundary = resolve(IErrorBoundaryService)
	public readonly i18n = resolve(I18N)
	private readonly authService = resolve(IAuthService)

	private readonly followStore = resolve(IFollowStore)
	private readonly followPlan = resolve(IFollowPlanStore)
	private readonly guide = resolve(IGuideService)
	private readonly homeArea = resolve(IHomeAreaPromptService)
	private readonly history = resolve(IHistory)
	private readonly onboarding = resolve(IOnboardingService)
	private readonly ea = resolve(IEventAggregator)
	public readonly actionMenu = resolve(IActionMenuService)
	private readonly notificationPrompt = resolve(INotificationPromptService)
	private readonly router = resolve(IRouter)
	public readonly userStore = resolve(IUserStore)
	/** Where the page header takes this route's Share button. */
	public readonly headerSlot = resolve(IPageHeaderSlot)
	public readonly dockSlot = resolve(IDockSlot)
	private readonly analytics = resolve(IAnalyticsService)
	/** The share preview sheet, composed by the view. */
	public readonly sharePreview = new LazySharePreview()
	private abortController: AbortController | null = null

	/** Help sheet ref; its trigger lives in the FAB launcher. */
	public pageHelp: PageHelp | undefined
	/** Disposer for this route's contributed FAB actions. */
	private fabDisposer: (() => void) | null = null
	// Shows the launcher again; held while edit mode hides it.
	private showLauncher: (() => void) | null = null

	public get isOnboarding(): boolean {
		return this.onboarding.isOnboarding
	}

	public get isAuthenticated(): boolean {
		return this.authService.isAuthenticated
	}

	/**
	 * How many more artists a signed-in fan may follow under the plan, when 3
	 * or fewer: the remaining-follows card shows then. Null hides the card (a
	 * guest, the plan not read yet, or plenty remaining).
	 */
	public get remainingFollows(): number | null {
		const plan = this.followPlan.plan
		if (!this.isAuthenticated || !plan || this.isLoading) return null
		const remaining = Math.max(
			0,
			tierSpec(plan.tier).followLimit - this.artists.length,
		)
		return remaining <= 3 ? remaining : null
	}

	public get planTier(): FollowPlanTier {
		return this.followPlan.plan?.tier ?? 'liveHouse'
	}

	public async openPlan(): Promise<void> {
		await this.router.load('/settings/plan')
	}

	/** The artists the Tier view holds in its three rows, in the row order. */
	public get tierListed(): MyArtist[] {
		const rows = groupByTierRow(
			this.artists,
			(a) => a.artist.id,
			(a) => a.hype,
			new Set(this.excludedIds),
		)
		return [...rows.away, ...rows.nearby, ...rows.home]
	}

	/**
	 * The Share button shows while the list holds an artist, outside edit
	 * mode. On the Tier view it is disabled while no artist stands in a row.
	 */
	public get showShare(): boolean {
		return !this.isLoading && !this.editing && this.artists.length > 0
	}

	public get shareDisabled(): boolean {
		return this.view === 'tier' && this.tierListed.length === 0
	}

	/**
	 * The Share button is outlined until the fan has made the list their own (a
	 * level other than the default), then filled.
	 */
	public get shareVariant(): '' | 'outlined' {
		return this.artists.some((a) => a.hype !== DEFAULT_HYPE) ? '' : 'outlined'
	}

	/**
	 * Share, on the list view, shows the Tier view where the image is made;
	 * on the Tier view it opens the share preview.
	 */
	public onShare(): void {
		if (this.view === 'list') {
			this.switchView('share_button')
			return
		}
		void this.openShare()
	}

	/** Fetched ahead of the tap; a failure is left to the tap to show. */
	private async loadSharePreview(): Promise<SharePreview | null> {
		try {
			return await this.sharePreview.load()
		} catch (err) {
			// Offline, or the chunk replaced by a deploy: the next tap tries again.
			this.logger.error('The share preview could not be loaded', { error: err })
			return null
		}
	}

	/** Open the share preview with the tier list of the rows as they are now. */
	private async openShare(): Promise<void> {
		// Without waiting when the preload got there first.
		const preview = this.sharePreview.view ?? (await this.loadSharePreview())
		if (!preview) {
			this.ea.publish(new Snack(this.i18n.tr('sharePreview.failed')))
			return
		}
		const artists = this.tierListed.map((a) => ({
			name: a.artist.name,
			hue: artistHue(a.artist.name),
			hype: a.hype,
		}))
		const kept = new Set(this.excludedIds)
		const excludedCount = this.artists.filter((a) =>
			kept.has(a.artist.id),
		).length
		const tr = (key: string, options?: Record<string, unknown>): string =>
			this.i18n.tr(key, options)
		preview.open({
			kind: 'tier',
			heading: tr('tierShare.heading'),
			hashtag: tr('tierShare.hashtag'),
			address: shareAddress(
				window.location.origin,
				`/${pathOf('welcome')}`,
				'tier',
			),
			imageCount: 1,
			load: async () => {
				// The drawing code is fetched when a fan first shares: it is not
				// needed for the first screen.
				const { renderTierImage, TIER_ARTIST_LIMIT, tierArtists } =
					await import('./share/tier-image')
				return {
					itemCount: Math.min(tierArtists(artists).length, TIER_ARTIST_LIMIT),
					images: [
						{
							id: 'tier',
							name: tr('tierShare.name'),
							alt: tr('tierShare.name'),
							fileName: 'liverty-tier-list.png',
							draw: () =>
								renderTierImage({
									artists,
									text: {
										title: [tr('tierShare.title1'), tr('tierShare.title2')],
										captions: {
											away: tr('tierShare.away'),
											nearby: tr('tierShare.nearby'),
											home: tr('tierShare.home'),
										},
										more: (count) => tr('tierShare.more', { count }),
									},
								}),
						},
					],
				}
			},
			report: (outcome, _images, artistCount) => {
				this.analytics.capture(Events.TierShared, {
					outcome,
					artist_count: artistCount,
					excluded_count: excludedCount,
				})
				// The tier list story goes on to the Timetable once the list is
				// shared or saved; a closed preview leaves the fan here.
				if (outcome !== 'cancelled' && this.onboarding.followsTierStory) {
					void this.router.load(pathOf('timetable'))
				}
			},
		})
	}

	/** Get the artist ID string for template bindings. */
	public artistId(myArtist: MyArtist): string {
		return myArtist.artist.id
	}

	/** Get the artist name string for template bindings. */
	public artistName(myArtist: MyArtist): string {
		return myArtist.artist.name
	}

	public async loading(_params?: Params, next?: RouteNode): Promise<void> {
		// Synchronous prelude only — set before first paint. The fetch is kicked
		// off non-blocking so the router attaches this view immediately instead of
		// holding the outgoing screen frozen until the RPC resolves. The
		// AbortController is owned by loadArtists() (single owner): creating it
		// here too would let loadArtists()'s abort-first abort the just-created
		// controller, AbortError-ing the very first load.
		this.isLoading = true
		// `view=tier` in the address wins; otherwise the device's last choice.
		this.view =
			next?.queryParams.get('view') === 'tier' ? 'tier' : loadMyArtistsView()
		this.excludedIds = [...loadTierExcluded()]
		// Edit mode is not persisted across navigation — always start fresh.
		this.editing = false
		this.left = false
		void this.loadTierView().then((loaded) => {
			// The list stays; the device keeps the chosen view for next time.
			if (loaded || this.left || this.view !== 'tier') return
			this.view = 'list'
			this.writeViewAddress()
			this.sayTierViewFailed()
		})
		void this.loadSharePreview()
		void this.loadArtists()
		if (this.isAuthenticated) {
			this.followPlan.ensureLoaded().catch((err: unknown) => {
				this.logger.warn('Reading the follow plan failed', { error: err })
			})
		}

		// Signup banner visible for any guest user on this page (during AND after
		// onboarding) — per signup-prompt-banner capability "Banner appears for
		// guest user during onboarding" / "after onboarding" scenarios.
		if (!this.isAuthenticated) {
			this.showSignupBanner = true
		}
	}

	/**
	 * Fetch followed artists. Owns the request AbortController (abort-first then
	 * create), mirroring timetable-route.ts's loadData(). Returns a Promise so
	 * production can fire-and-forget it (`void this.loadArtists()`) while tests
	 * await it deterministically.
	 */
	public async loadArtists(): Promise<void> {
		this.abortController?.abort()
		this.abortController = new AbortController()
		this.isLoading = true

		try {
			const followed = await this.followStore.listFollowed(
				this.abortController.signal,
			)
			this.artists = followed.map((fa) => ({
				...fa,
				color: artistColor(fa.artist.name),
			}))
			this.prevHypes = new Map(this.artists.map((a) => [a.artist.id, a.hype]))
			this.logger.info('Followed artists loaded', {
				count: this.artists.length,
			})
			// Behind the home-area prompt the moment waits until it has closed.
			this.requestTierMoment()
			// A load that came back empty: no Home dot to explain, so no prompt.
			// A failed or aborted load says nothing about the follows.
			if (this.artists.length === 0) this.homeArea.nothingToAsk('my-artists')
		} catch (err) {
			if ((err as Error).name !== 'AbortError') {
				this.logger.error('Failed to load followed artists', { error: err })
			}
		} finally {
			this.isLoading = false
		}
	}

	public attached(): void {
		// @watch does not fire on initial bind, so seed the registration here.
		this.refreshMenuActions()
		// Opened on the Tier view by the device's choice: the address names it.
		if (this.view === 'tier') this.writeViewAddress()
	}

	// --- Swap between the list and the Tier view ---

	/** False when the chunk cannot be fetched; a later call tries again. */
	private loadTierView(): Promise<boolean> {
		this.tierViewLoad ??= import('./tier-view/tier-view').then(
			(m) => {
				this.tierViewComponent = m.TierView
				return true
			},
			// Offline, or the chunk replaced by a deploy.
			(err: unknown) => {
				this.tierViewLoad = null
				this.logger.error('The Tier view could not be loaded', { error: err })
				return false
			},
		)
		return this.tierViewLoad
	}

	private sayTierViewFailed(): void {
		this.ea.publish(new Snack(this.i18n.tr('myArtists.tier.loadFailed')))
	}

	/**
	 * The swap tile (or Share on the list view) was tapped. The view turns
	 * over like a card inside a View Transition, as Discovery's does; under
	 * reduced motion a global rule replaces the turn with a short fade. The
	 * callback flushes Aurelia's queue synchronously (`runTasks()`) and
	 * returns nothing: the browser suspends rAF while it snapshots.
	 */
	public switchView(
		source: MyArtistsViewChangedProps['source'] = 'swap_tile',
	): void {
		if (this.revealing) return
		const next: MyArtistsView = this.view === 'tier' ? 'list' : 'tier'
		// The view turns over only to a Tier view that is there to show.
		if (next === 'tier' && !this.tierViewComponent) {
			void this.loadTierView().then((loaded) => {
				// Left the screen, started editing the list, or a second tap already
				// turned the view.
				if (this.left || this.editing || this.view === 'tier') return
				if (loaded) this.switchView(source)
				else this.sayTierViewFailed()
			})
			return
		}
		this.analytics.capture(Events.MyArtistsViewChanged, {
			view: next,
			source,
		})
		if (typeof document.startViewTransition !== 'function') {
			this.applyView(next)
			return
		}
		const root = document.documentElement
		root.classList.add('vt-suppress-root')
		this.revealing = true
		runTasks()
		const transition = document.startViewTransition(() => {
			this.applyView(next)
			runTasks()
		})
		void transition.ready.catch(() => {})
		void transition.finished.finally(() => {
			root.classList.remove('vt-suppress-root')
			this.revealing = false
		})
	}

	/**
	 * A switch rewrites the address in place (no history entry, so Back leaves
	 * My Artists as it would have) and is remembered on the device.
	 */
	private applyView(view: MyArtistsView): void {
		this.view = view
		this.writeViewAddress()
		saveMyArtistsView(view)
	}

	private writeViewAddress(): void {
		this.history.replaceState(
			null,
			'',
			this.view === 'tier' ? '/my-artists?view=tier' : '/my-artists',
		)
	}

	/** On the Tier view the first-visit moment may be due; leaving ends it. */
	protected viewChanged(view: MyArtistsView): void {
		if (view === 'tier') {
			// While loading, the follows are not this visit's yet: the load asks.
			if (!this.isLoading) this.requestTierMoment()
		} else {
			this.guide.dismiss('myArtists.tier', 'route_leave')
		}
	}

	/**
	 * Whether the fan has chosen a hype level. A guest's follows say who set
	 * each level. The server's list does not, so for a signed-in fan a level
	 * other than the default counts as chosen (a fan who picked Nearby on
	 * purpose and nothing else is told once more).
	 */
	private get fanHasSetHype(): boolean {
		return this.isAuthenticated
			? this.artists.some((a) => a.hype !== DEFAULT_HYPE)
			: this.followStore.guestFollows.some((f) => f.hypeSetBy === 'fan')
	}

	/**
	 * The artist the Tier view's guide moment lights: the first under NEARBY,
	 * or under HOME when NEARBY is empty. Empty when neither row holds one.
	 */
	public get tierGuideId(): string {
		const rows = groupByTierRow(
			this.artists,
			(a) => a.artist.id,
			(a) => a.hype,
			new Set(this.excludedIds),
		)
		return (rows.nearby[0] ?? rows.home[0])?.artist.id ?? ''
	}

	/**
	 * The Tier view's guide moment (my-artists "The Tier view's guide moment"),
	 * for a guest and a signed-in fan alike, while no hype level is the fan's.
	 */
	private requestTierMoment(): void {
		if (this.view !== 'tier' || this.editing) return
		if (this.fanHasSetHype || this.tierGuideId === '') return
		this.guide.request('myArtists.tier')
	}

	/** Edit is available only once there are followed artists to edit. */
	private get canEdit(): boolean {
		return !this.isLoading && this.artists.length > 0
	}

	/**
	 * This route's FAB actions. Edit lives in the launcher — not the top-right
	 * header "dead zone" this feature exists to eliminate. It is a COMMAND (not a
	 * toggle): tapping it enters edit mode and closes the launcher so the user
	 * lands directly on the un-dimmed, editable list. While editing, the route
	 * hides the launcher (`editingChanged`); exit is via the in-list Done bar.
	 */
	private buildMenuActions(): MenuAction[] {
		// The first action sits closest to the FAB on the thumb arc.
		const actions: MenuAction[] = []
		if (this.canEdit) {
			actions.push({
				id: 'edit',
				labelKey: 'myArtists.edit',
				icon: 'edit',
				kind: 'command',
				invoke: () => this.startEditing(),
			})
		}
		actions.push(helpAction(() => this.pageHelp?.open()))
		return actions
	}

	/**
	 * Re-register whenever edit-availability changes, so the edit item appears
	 * and drops with the list — one declarative trigger rather than scattered
	 * manual refresh calls (mirrors the timetable's context @watch).
	 */
	@watch((vm: MyArtistsRoute) => vm.canEdit)
	protected onFabContextChanged(): void {
		this.refreshMenuActions()
	}

	/**
	 * Edit mode hides the whole launcher, the Settings item of the tab pages
	 * included, and shows it again when edit mode ends: on Done, when the last
	 * artist is removed, and on leaving the page (`detaching`).
	 */
	public editingChanged(editing: boolean): void {
		if (editing) {
			this.showLauncher ??= this.actionMenu.hide(this)
		} else {
			this.showLauncher?.()
			this.showLauncher = null
		}
	}

	private refreshMenuActions(): void {
		this.fabDisposer?.()
		this.fabDisposer = this.actionMenu.register(this, this.buildMenuActions())
	}

	public detaching(): void {
		this.left = true
		this.guide.dismiss('myArtists.tier', 'route_leave')
		this.fabDisposer?.()
		this.fabDisposer = null
		this.abortController?.abort()
		this.abortController = null
		this.undoHandle?.dismiss()
		this.editing = false
	}

	// --- Edit-mode toggle ---

	/**
	 * Edit in the action menu: editing happens on the list view, so the Tier
	 * view turns to it first, in the same transition.
	 */
	private startEditing(): void {
		if (this.view === 'list') {
			this.toggleEditing()
			return
		}
		this.guide.dismiss('myArtists.tier', 'route_leave')
		void inListTransition(() => {
			this.applyView('list')
			this.editing = true
		})
	}

	public toggleEditing(): void {
		void inListTransition(() => {
			this.editing = !this.editing
		})
	}

	// --- Unfollow with undo ---

	public unfollowArtist(artist: MyArtist): void {
		// Block unfollow during onboarding
		if (this.isOnboarding) return

		// Dismiss any previous undo snack (commits that unfollow)
		this.undoHandle?.dismiss()

		const artistId = this.artistId(artist)
		const artistName = this.artistName(artist)
		const index = this.artists.findIndex((a) => a.artist.id === artistId)
		if (index === -1) return

		// Optimistic removal, inside a View Transition.
		const doRemove = () => {
			this.artists.splice(index, 1)
			this.undoArtist = artist
			this.undoIndex = index
			// Auto-exit edit mode when the last artist is removed
			// (`editingChanged` shows the launcher again).
			if (this.artists.length === 0) {
				this.editing = false
			}
		}

		void inListTransition(doRemove)

		this.logger.info('Artist unfollowed (pending)', { name: artistName })

		const snack = new Snack(
			this.i18n.tr('myArtists.unfollowed', { name: artistName }),
			'info',
			{
				duration: 5000,
				action: {
					label: this.i18n.tr('myArtists.undo'),
					callback: () => this.undo(),
				},
				onDismiss: () => {
					if (this.undoArtist) {
						this.commitUnfollow(this.undoArtist, this.undoIndex)
						this.undoArtist = null
						this.undoHandle = null
					}
				},
			},
		)
		this.ea.publish(snack)
		this.undoHandle = snack.handle
	}

	private undo(): void {
		if (!this.undoArtist) return

		// Re-insert at original position, in the same transition as the removal
		// so the rows below make room instead of jumping down.
		const insertAt = Math.min(this.undoIndex, this.artists.length)
		const restored = this.undoArtist
		void inListTransition(() => {
			this.artists.splice(insertAt, 0, restored)

			// unfollowArtist() is only reachable via the edit-mode remove button,
			// so edit mode was active when this artist was removed. Restore it so
			// the user can continue removing without having to re-enter edit mode.
			this.editing = true
		})

		this.logger.info('Undo unfollow', {
			name: this.artistName(this.undoArtist),
		})

		this.undoArtist = null
		this.undoHandle = null
	}

	private commitUnfollow(artist: MyArtist, originalIndex: number): void {
		const artistId = this.artistId(artist)
		const artistName = this.artistName(artist)

		if (!this.isAuthenticated) {
			// Guest unfollow resolves synchronously (localStorage write, no RPC),
			// so there is no retry/revert path — followStore routes to the guest
			// queue internally based on auth state.
			void this.followStore.unfollow(artistId)
			this.logger.info('Unfollow committed (guest)', {
				name: artistName,
			})
			return
		}

		// Fire-and-forget RPC with 1 retry
		this.followStore
			.unfollow(artistId)
			.then(() => {
				this.logger.info('Unfollow committed', { name: artistName })
			})
			.catch((firstErr) => {
				this.logger.warn('Unfollow failed, retrying', {
					name: artistName,
					error: firstErr,
				})
				this.followStore
					.unfollow(artistId)
					.then(() => {
						this.logger.info('Unfollow committed on retry', {
							name: artistName,
						})
					})
					.catch((retryErr) => {
						this.logger.error('Failed to unfollow artist after retry', {
							name: artistName,
							error: retryErr,
						})
						// Revert optimistic removal
						const insertAt = Math.min(originalIndex, this.artists.length)
						this.artists.splice(insertAt, 0, artist)
						this.ea.publish(
							new Snack(
								this.i18n.tr('myArtists.failedUnfollow', {
									name: artistName,
								}),
							),
						)
					})
			})
	}

	// --- Hype level change (a row's `hype-changed` event) ---

	/** A level picked with the 🔥 dots: saved, and a signed-in fan hears what it does. */
	public onHypeInput(artist: MyArtist, newHype: Hype): void {
		this.applyHype(artist, newHype, { snack: true })
	}

	/**
	 * Apply a level for `artist`: at once on screen, saved by the follow store
	 * (a guest's on the device, a signed-in fan's by RPC with one retry), and put
	 * back with the failure message when the save fails twice. `snack` says
	 * whether a signed-in fan then hears which concerts reach them by push; a move
	 * in the Tier view says it already in its row. `rollback` runs when the
	 * level is put back.
	 */
	private applyHype(
		artist: MyArtist,
		hype: Hype,
		options: { snack: boolean; rollback?: () => void },
	): void {
		const artistId = artist.artist.id
		const prev = this.prevHypes.get(artistId) ?? 'watch'
		if (prev === hype) return

		// Update the artist object so Aurelia re-renders the dot selection
		artist.hype = hype

		// Hype editing is fully decoupled from onboarding state (#444): every
		// change applies and persists, and onboarding is never mutated here.
		//
		// Unauthenticated: persist to guest storage. The signup banner is already
		// visible from loading(); no host-side toggle needed. followStore routes to
		// the guest queue internally (synchronous localStorage write, no RPC). A
		// guest hears no hype snack: the sign-up banner is their one prompt.
		if (!this.isAuthenticated) {
			this.prevHypes.set(artistId, hype)
			void this.followStore.setHype(artistId, hype)
			return
		}

		// Authenticated: accept and persist
		this.prevHypes.set(artistId, hype)

		const saved = (): void => {
			if (options.snack) void this.showHypeSnack(artist, hype)
		}
		this.followStore
			.setHype(artistId, hype)
			.then(() => {
				this.logger.info('Hype level updated', { artistId, hype })
				saved()
			})
			.catch((firstErr) => {
				this.logger.warn('Hype level update failed, retrying', {
					artistId,
					error: firstErr,
				})
				this.followStore
					.setHype(artistId, hype)
					.then(() => {
						this.logger.info('Hype level updated on retry', {
							artistId,
							hype,
						})
						saved()
					})
					.catch((retryErr) => {
						this.logger.error('Failed to update hype level after retry', {
							error: retryErr,
						})
						artist.hype = prev
						this.prevHypes.set(artistId, prev)
						options.rollback?.()
						this.ea.publish(new Snack(this.i18n.tr('myArtists.failedHype')))
					})
			})
	}

	// --- Moves in the Tier view (`tier-move`) ---

	/**
	 * An artist was moved to a row. A level row sets the level (and brings the
	 * artist back onto the image); 「載せない」 keeps the artist off the image and
	 * leaves its level. Either way the first move ends the guide moment.
	 */
	public onTierMove(artist: MyArtist, row: TierRowKey): void {
		this.guide.acted('myArtists.tier')
		const id = artist.artist.id
		const wasExcluded = this.excludedIds.includes(id)
		const name = artist.artist.name
		void inListTransition(() => {
			if (row === 'excluded') {
				if (!wasExcluded) this.setExcluded(id, true)
				this.tierAnnouncement = this.i18n.tr('myArtists.tier.kept', { name })
				return
			}
			if (wasExcluded) this.setExcluded(id, false)
			this.applyHype(artist, row, {
				snack: false,
				rollback: () => {
					if (wasExcluded) this.setExcluded(id, true)
				},
			})
			this.tierAnnouncement = this.i18n.tr('myArtists.tier.moved', {
				name,
				row: row.toUpperCase(),
			})
		})
	}

	private setExcluded(artistId: string, excluded: boolean): void {
		// From storage, not from excludedIds: an unfollow saved while this
		// screen is open has removed its artist there.
		const ids = loadTierExcluded()
		if (excluded) ids.add(artistId)
		else ids.delete(artistId)
		this.excludedIds = [...ids]
		saveTierExcluded(ids)
	}

	/**
	 * After a saved hype change, say which new concerts of the artist reach
	 * the fan by push. With push on, a level's snack shows only the first time
	 * the fan picks it on this device. With push off it shows on every change
	 * except Watch, and its action offers push, or opens Settings where the
	 * browser blocked or cannot receive it. A newer snack for the same artist
	 * replaces the earlier one.
	 */
	private async showHypeSnack(artist: MyArtist, hype: Hype): Promise<void> {
		const state = await this.notificationPrompt.pushState()
		if (state === 'on') {
			if (loadHypeSnackSeen(hype)) return
			saveHypeSnackSeen(hype)
			const message =
				hype === 'watch'
					? this.i18n.tr('hypeReach.watch', { name: artist.artist.name })
					: this.hypeSnackText('hypeReach.on', artist, hype)
			this.publishHypeSnack(artist, message)
			return
		}
		if (hype === 'watch') return
		const action =
			state === 'offerable'
				? {
						label: this.i18n.tr('notificationPrompt.action'),
						callback: () => {
							void this.notificationPrompt.accept({
								source: 'notification_prompt',
							})
						},
					}
				: {
						label: this.i18n.tr('hypeReach.settings'),
						callback: () => {
							void this.router.load('settings')
						},
					}
		this.publishHypeSnack(
			artist,
			this.hypeSnackText('hypeReach.off', artist, hype),
			action,
		)
	}

	private hypeSnackText(key: string, artist: MyArtist, hype: Hype): string {
		return this.i18n.tr(key, {
			name: artist.artist.name,
			places: hypeReachWords(
				hype,
				this.userStore.currentHome ?? undefined,
				(k, o) => this.i18n.tr(k, o),
			),
		})
	}

	private publishHypeSnack(
		artist: MyArtist,
		message: string,
		action?: { label: string; callback: () => void },
	): void {
		this.ea.publish(
			new Snack(message, 'info', {
				icon: 'bell',
				replaceKey: `hype:${artist.artist.id}`,
				...(action && { action }),
			}),
		)
	}

	public onSignupRequested(): void {
		this.errorBoundary.addBreadcrumb('action', 'start_sign_up')
		this.authService.signUp({
			uiLocales: currentLanguage(this.i18n),
			source: 'my_artists_prompt',
		})
	}

	public hypeIcon(artist: MyArtist): string {
		return HYPE_TIERS[artist.hype]?.icon ?? '\u{1F525}'
	}
}

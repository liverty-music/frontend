import { I18N } from '@aurelia/i18n'
import { IRouter, type Params, type RouteNode } from '@aurelia/router'
import { IEventAggregator, ILogger, observable, resolve, watch } from 'aurelia'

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
import { artistHue } from '../../adapter/view/artist-colors'
import { HYPE_TIERS, hypeReachWords } from '../../adapter/view/hype-display'
import type { PageHelp } from '../../components/page-help/page-help'
import { type FollowedArtist, type Hype } from '../../entities/follow'
import { type FollowPlanTier, tierSpec } from '../../entities/follow-plan'
import { type FailureCause, failureCause } from '../../failure/failure-cause'
import { IFailureSnack } from '../../failure/failure-snack'
import {
	Events,
	IAnalyticsService,
} from '../../lib/analytics/analytics-service'
import {
	helpAction,
	IActionMenuService,
	type MenuAction,
} from '../../services/action-menu-service'
import { IAuthService } from '../../services/auth-service'
import { IDockSlot } from '../../services/dock-slot'
import { IFollowPlanStore } from '../../services/follow-plan-store'
import { IFollowStore } from '../../services/follow-store'
import { IGuideService } from '../../services/guide-service'
import { INotificationPromptService } from '../../services/notification-prompt-service'
import { IOnboardingService } from '../../services/onboarding-service'
import {
	IPromptCardService,
	type PromptCardKind,
} from '../../services/prompt-card-service'
import { IUserStore } from '../../services/user-store'
import { IViewTransitionService } from '../../services/view-transition-service'
import type { TierSharedDetail } from './share/tier-share-button'
import { groupByTierRow, type TierRowKey } from './tier-view/tier-rows'

export interface MyArtist extends FollowedArtist {
	hue: number
}

export class MyArtistsRoute {
	/** The rows: the store's follows without the artist whose Undo is offered. */
	public artists: MyArtist[] = []
	/** A row for each followed artist by id; an artist keeps the same object. */
	private rows = new Map<string, MyArtist>()
	/** The number of each artist's latest hype change, and of the one said. */
	private readonly hypePicks = new Map<string, number>()
	private readonly hypeAnswers = new Map<string, number>()
	/** `error`: the follow list could not be read, so what the fan follows is unknown. */
	public loadState: 'loading' | 'ready' | 'error' = 'loading'
	/** Why the last read failed, for the page error. */
	public cause: FailureCause = 'service'

	// Edit-mode state: toggles per-row remove controls. @observable so
	// `editingChanged` hides the launcher while editing (exit is via the in-list
	// Done bar).
	@observable public editing = false
	/** The Tier view's guide moment, not the fan, turned edit mode on. */
	private momentOpenedEditing = false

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
	private tierViewLoad: Promise<void> | null = null
	private left = false

	/**
	 * The artists that were kept off the tier list image before a move that is
	 * not saved yet. The device holds that choice, not the follow store.
	 */
	private readonly keptOffBeforeMove = new Set<string>()

	/** Removed from the list while its Undo is offered; not unfollowed yet. */
	private undoArtist: MyArtist | null = null
	private undoHandle: SnackHandle | null = null

	private readonly logger = resolve(ILogger).scopeTo('MyArtistsRoute')
	private readonly transitions = resolve(IViewTransitionService)
	private readonly promptCards = resolve(IPromptCardService)
	public readonly i18n = resolve(I18N)
	private readonly authService = resolve(IAuthService)

	private readonly followStore = resolve(IFollowStore)
	private readonly followPlan = resolve(IFollowPlanStore)
	private readonly guide = resolve(IGuideService)
	private readonly history = resolve(IHistory)
	private readonly onboarding = resolve(IOnboardingService)
	private readonly ea = resolve(IEventAggregator)
	private readonly failureSnack = resolve(IFailureSnack)
	public readonly actionMenu = resolve(IActionMenuService)
	private readonly notificationPrompt = resolve(INotificationPromptService)
	private readonly router = resolve(IRouter)
	public readonly userStore = resolve(IUserStore)
	public readonly dockSlot = resolve(IDockSlot)
	private readonly analytics = resolve(IAnalyticsService)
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

	/** What stands in the place of the list, which needs the fan's User too. */
	public get shownState(): 'account' | 'loading' | 'ready' | 'error' {
		return this.userStore.accountFailed ? 'account' : this.loadState
	}

	/** The prompt card the list opens with, or null (prompt-card). */
	public get promptCard(): PromptCardKind | null {
		return this.promptCards.cardFor()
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
		if (!this.isAuthenticated || !plan || this.shownState !== 'ready')
			return null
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

	/** The fan's share of the tier list ended (`tier-shared`). */
	public onTierShared(detail: TierSharedDetail): void {
		this.analytics.capture(Events.TierShared, {
			outcome: detail.outcome,
			artist_count: detail.artistCount,
			excluded_count: detail.excludedCount,
			has_display_name: detail.hasDisplayName,
		})
		// The fan stays here whatever the outcome, on the tier list story too:
		// onboarding forces no navigation, and the Timetable is on the bottom
		// navigation.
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
		this.loadState = 'loading'
		// `view=tier` in the address wins; otherwise the device's last choice.
		this.view =
			next?.queryParams.get('view') === 'tier' ? 'tier' : loadMyArtistsView()
		this.excludedIds = [...loadTierExcluded()]
		// Edit mode is not persisted across navigation — always start fresh.
		this.editing = false
		this.left = false
		void this.loadTierView().catch((err: unknown) => {
			// The list stays; the device keeps the chosen view for next time.
			if (this.left || this.view !== 'tier') return
			this.view = 'list'
			this.writeViewAddress()
			this.failureSnack.show('myArtists.tier.openFailed', err)
		})
		void this.loadArtists()
		if (this.isAuthenticated) {
			this.followPlan.ensureLoaded().catch((err: unknown) => {
				this.logger.warn('Reading the follow plan failed', { error: err })
			})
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
		const { signal } = this.abortController
		// A page error stays while it tries again.
		if (this.loadState !== 'error') this.loadState = 'loading'

		try {
			await this.followStore.listFollowed(signal)
			// A later load owns the screen.
			if (signal.aborted) return
			this.showFollows()
			this.loadState = 'ready'
			this.logger.info('Followed artists loaded', {
				count: this.artists.length,
			})
			// Behind the home-area prompt the moment waits until it has closed.
			this.requestTierMoment()
		} catch (err) {
			// An aborted read fails as a canceled ConnectError or an AbortError.
			if (signal.aborted) return
			this.logger.error('Failed to load followed artists', { error: err })
			this.cause = failureCause(err)
			this.loadState = 'error'
		}
	}

	/** The User is here after all: read what was not shown without it. */
	@watch((vm: MyArtistsRoute) => vm.userStore.accountFailed)
	protected onAccountFailedChanged(failed: boolean): void {
		if (failed) return
		this.loadState = 'loading'
		void this.loadArtists()
	}

	/**
	 * Builds the rows from the follow store, the one place that knows what the
	 * fan follows, with the choices still being saved. Runs on every change of
	 * it, and at once where this screen makes the change itself: a View
	 * Transition and a row's own feedback read the rows in the same turn.
	 */
	@watch((vm: MyArtistsRoute) => vm.followStore.follows)
	protected showFollows(): void {
		const rows = new Map<string, MyArtist>()
		for (const [id, follow] of this.followStore.follows) {
			const { artist } = follow
			const next = { ...follow, hue: artistHue(artist.name) }
			const row = this.rows.get(id)
			rows.set(id, row ? Object.assign(row, next) : next)
		}
		this.rows = rows
		const removedId = this.undoArtist?.artist.id
		this.artists = [...rows.values()].filter((a) => a.artist.id !== removedId)
	}

	public attached(): void {
		// @watch does not fire on initial bind, so seed the registration here.
		this.refreshMenuActions()
		// Opened on the Tier view by the device's choice: the address names it.
		if (this.view === 'tier') this.writeViewAddress()
		// The moment may have been shown before the screen was bound.
		if (this.guide.current === 'myArtists.tier') this.tierMomentChanged(true)
	}

	// --- Swap between the list and the Tier view ---

	/** Rejects when the chunk cannot be fetched; a later call tries again. */
	private loadTierView(): Promise<void> {
		this.tierViewLoad ??= import('./tier-view/tier-view').then(
			(m) => {
				this.tierViewComponent = m.TierView
			},
			// Offline, or the chunk replaced by a deploy.
			(err: unknown) => {
				this.tierViewLoad = null
				this.logger.error('The Tier view could not be loaded', { error: err })
				throw err
			},
		)
		return this.tierViewLoad
	}

	/**
	 * The swap tile was tapped. The view turns over like a card inside a View Transition, as Discovery's does; under
	 * reduced motion a global rule replaces the turn with a short fade.
	 */
	public switchView(): void {
		if (this.revealing) return
		const next: MyArtistsView = this.view === 'tier' ? 'list' : 'tier'
		// The view turns over only to a Tier view that is there to show.
		if (next === 'tier' && !this.tierViewComponent) {
			// Left the screen, started editing the list, or a second tap already
			// turned the view.
			const moot = () => this.left || this.editing || this.view === 'tier'
			void this.loadTierView().then(
				() => {
					if (!moot()) this.switchView()
				},
				(err: unknown) => {
					if (!moot()) this.failureSnack.show('myArtists.tier.openFailed', err)
				},
			)
			return
		}
		this.analytics.capture(Events.MyArtistsViewChanged, {
			view: next,
			source: 'swap_tile',
		})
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
			if (this.shownState === 'ready') this.requestTierMoment()
		} else {
			this.guide.dismiss('myArtists.tier', 'route_leave')
		}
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
		if (this.view !== 'tier') return
		if (this.followStore.fanHasSetHype || this.tierGuideId === '') return
		this.guide.request('myArtists.tier')
	}

	/** Edit is available only once there are followed artists to edit. */
	private get canEdit(): boolean {
		return this.shownState === 'ready' && this.artists.length > 0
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
		this.promptCards.endVisit()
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
		this.toggleEditing()
	}

	public toggleEditing(): void {
		// Decided before the guide moment ends: ending it may end edit mode itself
		// (`tierMomentChanged`), and flipping afterwards would turn it back on.
		const next = !this.editing
		// Done ends the Tier view's guide moment together with edit mode.
		if (!next) this.guide.dismiss('myArtists.tier', 'other_tap')
		void this.transitions.run(() => {
			this.editing = next
		})
	}

	/**
	 * The Tier view's guide moment puts the view in edit mode, so that the
	 * fan can move at once; when the moment ends (the first move, Done, a tap
	 * outside) the edit mode it opened ends with it.
	 */
	@watch((vm: MyArtistsRoute) => vm.guide.current === 'myArtists.tier')
	protected tierMomentChanged(shown: boolean): void {
		if (shown) {
			if (this.editing) return
			this.momentOpenedEditing = true
			this.editing = true
			return
		}
		if (!this.momentOpenedEditing) return
		this.momentOpenedEditing = false
		this.editing = false
	}

	// --- Unfollow with undo ---

	public unfollowArtist(artist: MyArtist): void {
		// Block unfollow during onboarding
		if (this.isOnboarding) return

		// Dismiss any previous undo snack (commits that unfollow)
		this.undoHandle?.dismiss()

		const artistId = this.artistId(artist)
		const artistName = this.artistName(artist)
		if (!this.artists.some((a) => a.artist.id === artistId)) return

		// Removed from the rows at once, inside a View Transition. The unfollow
		// is sent once its Undo is no longer offered.
		const doRemove = () => {
			this.undoArtist = artist
			this.showFollows()
			// Auto-exit edit mode when the last artist is removed
			// (`editingChanged` shows the launcher again).
			if (this.artists.length === 0) {
				this.editing = false
			}
		}

		void this.transitions.run(doRemove)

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
						void this.commitUnfollow(this.undoArtist)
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

		const artist = this.undoArtist
		this.undoArtist = null
		this.undoHandle = null
		// Back at its place, in the same transition as the removal so the rows
		// below make room instead of jumping down.
		void this.transitions.run(() => {
			this.showFollows()

			// unfollowArtist() is only reachable via the edit-mode remove button,
			// so edit mode was active when this artist was removed. Restore it so
			// the user can continue removing without having to re-enter edit mode.
			this.editing = true
		})

		this.logger.info('Undo unfollow', { name: this.artistName(artist) })
	}

	/**
	 * Unfollows the artist, with a second attempt for a signed-in fan. Refused
	 * twice, the store shows the artist again and the fan is told.
	 */
	private async commitUnfollow(artist: MyArtist): Promise<void> {
		const id = this.artistId(artist)
		const name = this.artistName(artist)
		try {
			const outcome = await this.followStore.unfollow(id, {
				secondAttempt: true,
			})
			if (outcome === 'superseded') return
			this.keptOffBeforeMove.delete(id)
			this.logger.info('Unfollow committed', { name })
		} catch (err) {
			this.logger.error('Failed to unfollow artist after retry', {
				name,
				error: err,
			})
			this.keepOffAgain(id)
			this.failureSnack.show('myArtists.failedUnfollow', err, {
				params: { name },
			})
		}
	}

	// --- Hype level change (a row's `hype-changed` event) ---

	/** A level picked with the 🔥 dots: saved, and a signed-in fan hears what it does. */
	public onHypeInput(artist: MyArtist, newHype: Hype): void {
		void this.applyHype(artist, newHype, { snack: true })
	}

	/**
	 * Sets a level for `artist`: shown at once, saved by the follow store (a
	 * guest's on the device, a signed-in fan's by the server with a second
	 * attempt), and back to the last saved one with the failure message when the
	 * save is refused. `snack` says whether a signed-in fan then hears which
	 * concerts reach them by push; a move in the Tier view says it already in its
	 * row, and a guest's one prompt is the sign-up card. Never touches the
	 * onboarding state (#444).
	 */
	private async applyHype(
		artist: MyArtist,
		hype: Hype,
		{ snack }: { snack: boolean },
	): Promise<void> {
		const artistId = artist.artist.id
		if (!this.changesLevel(artistId, hype)) return
		const saving = this.followStore.setHype(artistId, hype, {
			secondAttempt: true,
		})
		this.showFollows()
		try {
			// A later choice about the artist decides what is said and kept.
			if ((await saving) === 'superseded') return
		} catch (err) {
			this.logger.error('Failed to update hype level after retry', {
				artistId,
				error: err,
			})
			this.keepOffAgain(artistId)
			this.failureSnack.show('myArtists.failedHype', err)
			return
		}
		this.logger.info('Hype level updated', { artistId, hype })
		this.keptOffBeforeMove.delete(artistId)
		if (snack && this.isAuthenticated) void this.showHypeSnack(artist, hype)
	}

	private changesLevel(artistId: string, hype: Hype): boolean {
		return this.followStore.hypeByArtist.get(artistId) !== hype
	}

	// --- Moves in the Tier view (`tier-move`) ---

	/**
	 * An artist was moved to a row. A level row sets the level (and brings the
	 * artist back onto the image); 「画像に載せない」 keeps the artist off the image and
	 * leaves its level. Either way the first move ends the guide moment.
	 */
	public onTierMove(artist: MyArtist, row: TierRowKey): void {
		this.guide.acted('myArtists.tier')
		const id = artist.artist.id
		const wasExcluded = this.excludedIds.includes(id)
		const name = artist.artist.name
		void this.transitions.run(() => {
			if (row === 'excluded') {
				if (!wasExcluded) this.setExcluded(id, true)
				this.tierAnnouncement = this.i18n.tr('myArtists.tier.kept', { name })
				return
			}
			if (wasExcluded) {
				this.setExcluded(id, false)
				if (this.changesLevel(id, row)) this.keptOffBeforeMove.add(id)
			}
			void this.applyHype(artist, row, { snack: false })
			this.tierAnnouncement = this.i18n.tr('myArtists.tier.moved', {
				name,
				row: row.toUpperCase(),
			})
		})
	}

	/** The artist's last move is refused: back off the image, if it came from there. */
	private keepOffAgain(artistId: string): void {
		if (this.keptOffBeforeMove.delete(artistId))
			this.setExcluded(artistId, true)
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
		const artistId = artist.artist.id
		const pick = (this.hypePicks.get(artistId) ?? 0) + 1
		this.hypePicks.set(artistId, pick)
		const state = await this.notificationPrompt.pushState()
		// The backend answers in any order: a newer change has already spoken.
		if (pick < (this.hypeAnswers.get(artistId) ?? 0)) return
		this.hypeAnswers.set(artistId, pick)
		if (state === 'unknown') return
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
				: state === 'install'
					? {
							label: this.i18n.tr('notificationPrompt.addToHomeScreen'),
							callback: () => {
								void this.notificationPrompt.startInstall()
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

	public hypeIcon(artist: MyArtist): string {
		return HYPE_TIERS[artist.hype]?.icon ?? '\u{1F525}'
	}
}

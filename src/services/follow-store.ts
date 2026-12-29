import { I18N } from '@aurelia/i18n'
import { Code, ConnectError } from '@connectrpc/connect'
import { DI, IEventAggregator, ILogger, observable, resolve } from 'aurelia'

import { Snack } from '../../shared/ui/snack-bar/snack'
import { IFollowRpcClient } from '../adapter/rpc/client/follow-client'
import {
	clearKeptFollows,
	loadKeptFollows,
	saveKeptFollows,
} from '../adapter/storage/followed-artists-storage'
import { loadFollows, saveFollows } from '../adapter/storage/guest-storage'
import { ILocalStorage } from '../adapter/storage/local-storage'
import { forgetTierExcluded } from '../adapter/storage/tier-excluded-storage'
import {
	GUEST_MERGED_RECEIPT_PREFIX,
	guestMergedReceiptKey,
} from '../constants/storage-keys'
import type { Artist } from '../entities/artist'
import {
	DEFAULT_HYPE,
	type FollowedArtist,
	type GuestFollowedArtist,
	hasFollow,
	type Hype,
} from '../entities/follow'
import { GUEST_FOLLOW_LIMIT } from '../entities/follow-plan'
import { Events, IAnalyticsService } from '../lib/analytics/analytics-service'
import { followScreen } from '../lib/analytics/follow-properties'
import { waitBeforeSecondAttempt } from '../lib/second-attempt'
import { IAuthService } from './auth-service'
import { IConcertStore } from './concert-store'
import { IErrorBoundaryService } from './error-boundary-service'
import { GuestMigrationRequested } from './events/guest-migration-requested'
import { SignedOut } from './events/signed-out'
import { IFollowPlanStore } from './follow-plan-store'
import { DailyFollowCapError, FollowLimitReachedError } from './follow-refusal'
import { IHapticService } from './haptic-service'
import { IPromptCardService } from './prompt-card-service'

export const IFollowStore = DI.createInterface<IFollowStore>(
	'IFollowStore',
	(x) => x.singleton(FollowStore),
)

export interface IFollowStore extends FollowStore {}

/**
 * Observable owner of the follow set + hype, resolving guest (localStorage) vs
 * authenticated (backend) sources INTERNALLY so callers never branch on
 * `auth.isAuthenticated`.
 *
 * Single owner of the follow slice. It owns:
 *
 *   - the optimistic follow/unfollow/setHype/listFollowed facade and its
 *     `@observable followedArtists` projection,
 *   - the guest-vs-authed branching (guest persists to localStorage via the
 *     `guest-storage` adapter with NO RPC; authed calls `IFollowRpcClient`),
 *   - the persisted guest follow queue (push/splice in place for Aurelia array
 *     observation; hype stored inline in each `FollowedArtist`),
 *   - the auth-boundary responsibilities that used to live in
 *     `GuestDataMergeService`:
 *
 *       - `GuestMigrationRequested` → migrate the guest follow queue + hype to
 *         the backend with idempotent calls, draining each artist from the guest
 *         queue once it FULLY migrates (Follow + the SetHype of a level the guest set → only
 *         not-fully-migrated items survive) in a single batched localStorage
 *         write, then write the per-account guest-merge receipt.
 *       - `SignedOut` → clear the guest follow state AND evict the
 *         followed-artist projection so a next visitor on a shared browser sees
 *         nothing.
 *
 * `migrateGuestFollows` is also reused by the boot-reconcile task to heal a
 * crash/network partial migration on the next authenticated start.
 *
 * NOTE: `ConcertStore` reads the guest follow queue directly from the
 * `guest-storage` adapter (`loadFollows`) to avoid a DI cycle with this store,
 * and must keep doing so.
 */
export class FollowStore {
	private readonly logger = resolve(ILogger).scopeTo('FollowStore')
	private readonly errorBoundary = resolve(IErrorBoundaryService)
	private readonly authService = resolve(IAuthService)
	private readonly promptCards = resolve(IPromptCardService)
	private readonly rpcClient = resolve(IFollowRpcClient)
	private readonly concertStore = resolve(IConcertStore)
	private readonly storage = resolve(ILocalStorage)
	private readonly ea = resolve(IEventAggregator)
	private readonly haptic = resolve(IHapticService)
	private readonly analytics = resolve(IAnalyticsService)
	private readonly followPlan = resolve(IFollowPlanStore)
	private readonly i18n = resolve(I18N)

	@observable public followedArtists: Artist[] = []

	/**
	 * The hype level per followed artist, as of the last follow-list read or
	 * hype save. Replaced (never mutated) on every change so observers fire: the
	 * Timetable re-derives its highlights when a level changes, for example after
	 * the app raised it for a journey or the fan undid that raise.
	 */
	@observable public hypeByArtist: ReadonlyMap<string, Hype> = new Map()

	/**
	 * Guest (unauthenticated) follow queue, hydrated from localStorage on
	 * construction. Mutated in place (push/splice) so Aurelia array observation
	 * still sees the change.
	 */
	private readonly guestFollowsState: GuestFollowedArtist[] = loadFollows()
	// The signed-in follow list loaded once for this session, shared by the
	// boot prefetch and Discovery so the list is not fetched twice.
	private sessionLoad: Promise<FollowedArtist[]> | null = null

	/**
	 * The last follow or unfollow of each artist, and the last hype level; a
	 * later choice aborts it. A follow or unfollow replaces a hype level too.
	 */
	private readonly followChoices = new Map<string, AbortController>()
	private readonly hypeChoices = new Map<string, AbortController>()
	/** The turn of each artist that is on its way; the next one waits for it. */
	private readonly calls = new Map<string, Promise<unknown>>()
	/**
	 * The artists the server holds as followed: the last follow-list read, plus
	 * the follows and unfollows it accepted since. A failed call rolls back to
	 * this, not to what the screen showed before it.
	 */
	private readonly serverFollows = new Map<string, Artist>()

	constructor() {
		// GuestMigrationRequested fires on every successful authenticated callback
		// (sign-up AND returning sign-in) after the user id exists. Migration is
		// best-effort background work: a failure must not surface to the publisher
		// (auth-callback navigation), so swallow + log here. The receipt guard +
		// empty-queue no-op inside migrateGuestFollows make a redundant fire safe.
		this.ea.subscribe(
			GuestMigrationRequested,
			(event: GuestMigrationRequested) => {
				void this.migrateGuestFollows(event.userId).catch((err) => {
					this.logger.error('Guest follow migration failed', { error: err })
				})
			},
		)

		// SignedOut fires before the OIDC sign-out redirect. Self-clear is
		// synchronous and idempotent. Also drop the guest-merge receipts so a
		// fresh post-sign-out guest session can migrate NEW follows again — the
		// receipt's lifetime is one authenticated session, not forever.
		this.ea.subscribe(SignedOut, () => {
			// Nothing of the session that ended is sent again.
			for (const choices of [this.followChoices, this.hypeChoices]) {
				for (const choice of choices.values()) choice.abort()
				choices.clear()
			}
			this.serverFollows.clear()
			this.clear()
			this.clearReceipts()
			clearKeptFollows()
		})
	}

	public get followedIds(): ReadonlySet<string> {
		return new Set(this.followedArtists.map((a) => a.id))
	}

	public get followedCount(): number {
		return this.followedArtists.length
	}

	/**
	 * The persisted guest follow queue. Read by the migration drain and the boot
	 * reconcile task. The array is mutated in place so this is a live reference,
	 * not a snapshot.
	 */
	public get guestFollows(): readonly GuestFollowedArtist[] {
		return this.guestFollowsState
	}

	/**
	 * Follow an artist with optimistic UI update.
	 * Guest users persist to localStorage. Authenticated users call the backend
	 * RPC with rollback on failure. A failed follow of an artist the server
	 * holds as followed all the same (an unfollow that never reached it) is not
	 * rolled back, and resolves.
	 *
	 * At the plan's follow limit (a guest: 30) nothing is followed and a
	 * {@link FollowLimitReachedError} is thrown; the server's own refusal at the
	 * limit is rolled back and thrown the same way. A refusal for the daily cap
	 * of 50 new follows is rolled back and thrown as a {@link DailyFollowCapError}.
	 */
	public async follow(artist: Artist): Promise<void> {
		if (this.followedIds.has(artist.id)) return
		// Read before any wait: the fan may have moved on by the time it ends.
		const screen = followScreen(window.location.pathname)
		if (await this.atLimit()) {
			this.logger.info('Follow refused at the plan limit', {
				artist: artist.name,
			})
			throw new FollowLimitReachedError()
		}
		// A second tap may have followed it while the plan was being read.
		if (this.followedIds.has(artist.id)) return
		this.errorBoundary.addBreadcrumb('action', 'follow_artist')
		this.logger.info('Following artist', { artist: artist.name })

		const choice = this.chooseFollow(artist.id)

		// Optimistic update
		this.followedArtists = [...this.followedArtists, artist]

		if (!this.authService.isAuthenticated) {
			this.followGuest(artist)
			// The follow set changed: the timetable rendered for it is stale.
			this.concertStore.invalidateFollowerCache()
			this.promptCards.rearm()
			// A signed-in follow is reported by the server; a guest's is not.
			this.analytics.capture(Events.ArtistFollowGuest, {
				artist_id: artist.id,
				followed_count: this.guestFollowsState.length,
				source: screen,
			})
			// Meaningful confirm: pulse only once the action has committed (guest
			// writes are synchronous), never on a path that rolls back. No-op
			// where the Vibration API is unavailable.
			this.haptic.confirm()
			this.logger.info('Artist followed (guest)', {
				followed: this.followedCount,
			})
			return
		}

		try {
			await this.inTurn(artist.id, () => this.followOnServer(artist))
			// Confirm only after the RPC resolves, so a failed follow (rolled back
			// below) never delivers a false "committed" pulse.
			this.haptic.confirm()
			this.concertStore.invalidateFollowerCache()
			this.promptCards.rearm()
			this.logger.info('Artist followed', {
				followed: this.followedCount,
			})
		} catch (err) {
			// Rollback, unless a later choice is waiting for its own answer.
			if (!choice.aborted) {
				const at = this.followedArtists.findIndex((a) => a.id === artist.id)
				this.showServerFollow(artist.id, at)
			}
			// The server holds the follow all the same when the unfollow this one
			// replaced never reached it: the fan follows the artist, as asked.
			if (this.serverFollows.has(artist.id)) {
				this.logger.warn('Follow failed; the artist is still followed', {
					artist: artist.name,
					error: err,
				})
				return
			}
			if (err instanceof ConnectError) {
				if (err.code === Code.FailedPrecondition) {
					this.logger.info('Server refused the follow at the plan limit', {
						artist: artist.name,
					})
					throw new FollowLimitReachedError(err)
				}
				if (err.code === Code.ResourceExhausted) {
					this.logger.info('Server refused the follow for the daily cap', {
						artist: artist.name,
					})
					throw new DailyFollowCapError(err)
				}
			}
			this.logger.error('Failed to follow artist', {
				artist: artist.name,
				error: err,
			})
			throw err
		}
	}

	/**
	 * Whether the fan already follows as many artists as the plan allows, so a
	 * follow would be refused. A signed-in fan's plan is read first when it has
	 * not been; when that read fails, the server's check decides.
	 */
	public async atLimit(): Promise<boolean> {
		if (this.authService.isAuthenticated && !this.followPlan.plan) {
			try {
				await this.followPlan.ensureLoaded()
			} catch (err) {
				this.logger.warn('Reading the follow plan failed', { error: err })
			}
		}
		return this.isAtLimit()
	}

	/**
	 * Whether one more follow would exceed the plan's limit, by what is known
	 * now: a guest's kept follows against 30, a signed-in fan's follow list
	 * against the tier's limit once the plan is read (false before). For a
	 * control that moves something at once (Discovery's bubble); it saves a
	 * round trip only, the server's check is the rule.
	 */
	public isAtLimit(): boolean {
		if (!this.authService.isAuthenticated) {
			return this.guestFollowsState.length >= GUEST_FOLLOW_LIMIT
		}
		const limit = this.followPlan.followLimit
		return limit !== undefined && this.followedCount >= limit
	}

	/**
	 * Unfollow an artist. Unauthenticated users write to guest storage.
	 * Authenticated users call the backend RPC, after removing the artist at
	 * once (rolled back, and the error rethrown, if the RPC fails).
	 *
	 * With `secondAttempt` a failed call is sent once more first. False when a
	 * later follow or unfollow of the artist replaced this one while it waited:
	 * nothing was sent again and the caller changes nothing.
	 */
	public async unfollow(
		artistId: string,
		options: { secondAttempt?: boolean } = {},
	): Promise<boolean> {
		this.errorBoundary.addBreadcrumb('action', 'unfollow_artist')
		const choice = this.chooseFollow(artistId)
		if (!this.authService.isAuthenticated) {
			this.unfollowGuest(artistId)
			forgetTierExcluded(artistId)
			this.concertStore.invalidateFollowerCache()
			this.followedArtists = this.followedArtists.filter(
				(a) => a.id !== artistId,
			)
			// Meaningful confirm: only after the removal has committed. No-op
			// where the Vibration API is unavailable.
			this.haptic.confirm()
			return true
		}
		// Optimistic update: the artist leaves the list (and the count drops) at
		// once, and comes back at its old place if the server refuses.
		const index = this.followedArtists.findIndex((a) => a.id === artistId)
		this.followedArtists = this.followedArtists.filter((a) => a.id !== artistId)
		try {
			const sent = await this.send(
				choice,
				() => this.inTurn(artistId, () => this.unfollowOnServer(artistId)),
				options.secondAttempt,
			)
			if (!sent) return false
		} catch (err) {
			// Rollback, unless a later choice is waiting for its own answer.
			if (!choice.aborted) this.showServerFollow(artistId, index)
			throw err
		}
		// A list read while the call was on its way still held the artist. Not
		// after a later follow, which put it back.
		if (!choice.aborted) {
			this.followedArtists = this.followedArtists.filter(
				(a) => a.id !== artistId,
			)
		}
		// Confirm only after the RPC resolves, so a rejected unfollow never
		// pulses for an action that did not take effect.
		forgetTierExcluded(artistId)
		this.haptic.confirm()
		this.concertStore.invalidateFollowerCache()
		return true
	}

	/**
	 * The follow list, loaded once per signed-in session: later calls reuse the
	 * load in flight or done (follow, unfollow and `listFollowed` keep the
	 * projection current after it). Started at boot by `FollowPrefetchTask`, so
	 * Discovery usually finds it ready instead of waiting a round trip before
	 * choosing seeds. A failed load is retried by the next call. A guest's
	 * persisted queue is read each time, and `followedArtists` holds it before
	 * this returns.
	 */
	public ensureLoaded(): Promise<FollowedArtist[]> {
		if (!this.authService.isAuthenticated) return this.listFollowed()
		this.sessionLoad ??= this.listFollowed().catch((err: unknown) => {
			this.sessionLoad = null
			throw err
		})
		return this.sessionLoad
	}

	/**
	 * List followed artists. Unauthenticated users read from guest storage.
	 * Authenticated users call the backend FollowService.List RPC.
	 */
	public async listFollowed(signal?: AbortSignal): Promise<FollowedArtist[]> {
		let result: FollowedArtist[]
		if (!this.authService.isAuthenticated) {
			result = [...this.guestFollowsState]
		} else {
			result = await this.rpcClient.list(signal)
			this.serverFollows.clear()
			for (const { artist } of result) this.serverFollows.set(artist.id, artist)
			const sub = this.authService.user?.profile.sub
			if (sub)
				saveKeptFollows(
					sub,
					result.map((f) => f.artist),
				)
		}
		this.followedArtists = result.map((f) => f.artist)
		this.hypeByArtist = new Map(result.map((f) => [f.artist.id, f.hype]))
		return result
	}

	/**
	 * Re-read the signed-in fan's follow list (`FollowService.List`, not the
	 * session load) and return the artist's hype level, or undefined when the
	 * artist is not followed. Used after a saved journey, when the server may
	 * have raised the level. A changed level drops the rendered timetable so no
	 * screen paints the old highlights from cache.
	 */
	public async rereadHype(artistId: string): Promise<Hype | undefined> {
		const before = this.hypeByArtist.get(artistId)
		const list = await this.listFollowed()
		const after = list.find((f) => f.artist.id === artistId)?.hype
		if (after !== before) this.concertStore.invalidateFollowerCache()
		return after
	}

	/**
	 * The signed-in fan's followed artists as of the last follow-list load,
	 * kept on this device; empty for a guest or when nothing is kept. A hint for
	 * choosing Discovery's seeds before this session's list arrives — the
	 * follow state itself is `followedArtists`.
	 */
	public keptFollowedArtists(): Artist[] {
		const sub = this.authService.isAuthenticated
			? this.authService.user?.profile.sub
			: undefined
		return sub ? loadKeptFollows(sub) : []
	}

	/**
	 * Set the hype level for a followed artist. Unauthenticated users persist to
	 * guest storage; authenticated users call the backend RPC. `secondAttempt`
	 * and the answer are those of {@link unfollow}.
	 */
	public async setHype(
		artistId: string,
		hype: Hype,
		options: { secondAttempt?: boolean } = {},
	): Promise<boolean> {
		const choice = this.chooseHype(artistId)
		if (!this.authService.isAuthenticated) {
			this.setHypeGuest(artistId, hype)
			this.promptCards.rearm()
			return true
		}
		const sent = await this.send(
			choice,
			() => this.inTurn(artistId, () => this.rpcClient.setHype(artistId, hype)),
			options.secondAttempt,
		)
		if (!sent) return false
		this.recordHype(artistId, hype)
		this.promptCards.rearm()
		// Hype is rendered from the follower-scoped concert list, so a successful
		// change must invalidate it (after the RPC succeeds) or the timetable would
		// paint the old hype lane from cache for up to the stale window.
		this.concertStore.invalidateFollowerCache()
		return true
	}

	/** A follow or unfollow: no earlier call for the artist is sent again. */
	private chooseFollow(artistId: string): AbortSignal {
		this.hypeChoices.get(artistId)?.abort()
		return this.choose(this.followChoices, artistId)
	}

	/** A hype level: an earlier one is not sent again, or it would undo this one. */
	private chooseHype(artistId: string): AbortSignal {
		return this.choose(this.hypeChoices, artistId)
	}

	private choose(
		choices: Map<string, AbortController>,
		artistId: string,
	): AbortSignal {
		choices.get(artistId)?.abort()
		const choice = new AbortController()
		choices.set(artistId, choice)
		return choice.signal
	}

	/**
	 * Sends one guest follow, then the hype level the guest set for it.
	 * `dropped` when the account is at its plan's limit, `left` when a call
	 * failed and the item stays in the queue for a later authenticated start.
	 */
	private async mergeGuestFollow(
		follow: GuestFollowedArtist,
	): Promise<'merged' | 'dropped' | 'left'> {
		const { id, name } = follow.artist
		try {
			await this.followOnServer(follow.artist)
		} catch (err) {
			if (err instanceof ConnectError && err.code === Code.FailedPrecondition) {
				this.logger.info('Guest follow dropped at the account limit', {
					id,
					name,
				})
				return 'dropped'
			}
			// A refusal for the daily cap (ResourceExhausted) stays in the queue
			// like any other failure.
			this.logger.warn('Failed to follow artist during migration', {
				id,
				name,
				error: err,
			})
			return 'left'
		}

		// Merge a hype level the guest set (including the default level, so a
		// chosen Nearby is kept as the fan's choice) before counting the item as
		// migrated. A level the guest never set is not sent, so it does not
		// overwrite the account's level for an artist it already follows. A
		// SetHype failure means the item is NOT fully migrated: it stays in the
		// queue and the receipt is deferred, so reconcile retries it — otherwise
		// the guest's level would be lost forever once the receipt suppresses
		// re-migration.
		if (follow.hypeSetBy === 'fan') {
			try {
				await this.rpcClient.setHype(id, follow.hype)
			} catch (err) {
				this.logger.warn('Failed to set hype during migration', {
					artistId: id,
					hype: follow.hype,
					error: err,
				})
				return 'left'
			}
		}
		return 'merged'
	}

	/**
	 * `FollowService.Follow`, recording what the server accepted. Every follow
	 * goes through here, so that no rollback takes an accepted one for unknown.
	 */
	private async followOnServer(artist: Artist): Promise<void> {
		await this.rpcClient.follow(artist.id)
		this.serverFollows.set(artist.id, artist)
	}

	/** `FollowService.Unfollow`, recording what the server accepted. */
	private async unfollowOnServer(artistId: string): Promise<void> {
		await this.rpcClient.unfollow(artistId)
		this.serverFollows.delete(artistId)
	}

	/** Shows the artist as the server holds it, at `index` when followed. */
	private showServerFollow(artistId: string, index: number): void {
		const next = this.followedArtists.filter((a) => a.id !== artistId)
		const artist = this.serverFollows.get(artistId)
		if (artist) next.splice(index, 0, artist)
		this.followedArtists = next
	}

	/**
	 * Sends one artist's calls one at a time, so that they reach the server, and
	 * answer, in the order the fan made the choices. A turn is one choice: the
	 * calls of a merged guest follow share one.
	 */
	private inTurn<T>(artistId: string, call: () => Promise<T>): Promise<T> {
		const send = async (): Promise<T> => call()
		const previous = this.calls.get(artistId)
		const turn = previous ? previous.then(send, send) : send()
		this.calls.set(artistId, turn)
		const done = (): void => {
			if (this.calls.get(artistId) === turn) this.calls.delete(artistId)
		}
		void turn.then(done, done)
		return turn
	}

	/**
	 * Sends the call of a choice. With `secondAttempt`, a failed call is sent
	 * once more after the wait of a second attempt, whatever it failed with:
	 * following and hype levels set a state, so both are safe to repeat. False
	 * when `choice` was replaced; rejects with the failure of the last attempt.
	 */
	private async send(
		choice: AbortSignal,
		call: () => Promise<void>,
		secondAttempt = false,
	): Promise<boolean> {
		try {
			await call()
			return true
		} catch (err) {
			if (!secondAttempt) throw err
			if (choice.aborted) return false
			this.logger.warn('Saving failed, sending again', { error: err })
		}
		try {
			await waitBeforeSecondAttempt(choice)
			await call()
		} catch (err) {
			if (choice.aborted) return false
			throw err
		}
		return true
	}

	/**
	 * Build a lookup map of followed artists keyed by artist ID.
	 * Used by timetable-route to enrich concert data with artist info and hype levels.
	 */
	public async getFollowedArtistMap(
		signal?: AbortSignal,
	): Promise<Map<string, { artist: Artist; hype: Hype }>> {
		const followed = await this.listFollowed(signal)
		const map = new Map<string, { artist: Artist; hype: Hype }>()
		for (const fa of followed) {
			const id = fa.artist.id
			if (id) {
				map.set(id, { artist: fa.artist, hype: fa.hype })
			}
		}
		return map
	}

	/**
	 * Migrate the guest follow queue + the hype levels the guest set to the
	 * backend with idempotent calls. An item counts as FULLY migrated — and is
	 * drained from the queue — only when BOTH its `Follow` AND (when the guest
	 * set its hype) its `SetHype` succeed. The leftover queue holds only items that did not fully
	 * migrate, which a later reconcile retries without re-following already-merged
	 * artists. On full success (every item fully migrated) writes the per-account
	 * guest-merge receipt.
	 *
	 * Why SetHype gates the drain: once the receipt exists no later reconcile
	 * re-issues SetHype, so draining an item whose Follow succeeded but whose
	 * SetHype threw would lose the guest's hype level forever. Keeping such an item in
	 * the queue (and deferring the receipt) lets reconcile retry it; the backend
	 * Follow is idempotent, so the retried Follow is a no-op and the SetHype runs
	 * again.
	 *
	 * Best-effort: a single failed item is logged and does NOT abort the rest.
	 * The drain is applied in a SINGLE localStorage write at the end (not per
	 * item) to avoid an O(n^2) write storm on the post-signup hot path. Safe to
	 * call multiple times for the same account (backend Follow/SetHype are
	 * idempotent; the receipt makes the queue-level migration exactly-once).
	 */
	public async migrateGuestFollows(userId: string): Promise<void> {
		// Snapshot the queue up-front; the drain is applied once at the end.
		const queue = [...this.guestFollowsState]
		if (queue.length === 0) {
			// Nothing to migrate, but still record that this account has been
			// reconciled so a later residual-queue reconcile clears without
			// re-migrating.
			this.finishMerge(userId, 0)
			return
		}

		this.logger.info('Migrating guest follows', {
			userId,
			artistCount: queue.length,
		})

		// Ids of items that FULLY migrated (Follow + any required SetHype). Only
		// these are drained; everything else is left for reconcile to retry.
		const migratedIds: string[] = []
		// Artists the account refused at its plan's limit: dropped from the
		// guest data so they are never tried again.
		const droppedIds: string[] = []
		let allMigrated = true
		for (const follow of queue) {
			const { id } = follow.artist
			// One turn for the whole item: a choice the fan makes meanwhile is
			// sent after both of its calls, not between them.
			const outcome = await this.inTurn(id, () => this.mergeGuestFollow(follow))
			if (outcome === 'merged') migratedIds.push(id)
			else if (outcome === 'dropped') droppedIds.push(id)
			else allMigrated = false
		}

		// Single batched drain: remove the fully-migrated and the dropped items,
		// one write.
		this.removeGuestFollows([...migratedIds, ...droppedIds])
		if (droppedIds.length > 0) {
			this.ea.publish(
				new Snack(
					this.i18n.tr('followLimit.mergeDropped', {
						count: droppedIds.length,
					}),
					'info',
				),
			)
		}

		// Write the receipt only when every item fully migrated — a residual queue
		// means genuine failures remain, and the next reconcile should retry them
		// (no receipt yet) rather than clear them away.
		if (allMigrated) {
			this.finishMerge(userId, migratedIds.length)
			this.logger.info('Guest follow migration completed', { userId })
		} else {
			this.logger.warn(
				'Guest follow migration left failed items; receipt deferred to reconcile',
				{ userId, remaining: this.guestFollowsState.length },
			)
		}
	}

	/**
	 * Clear the guest follow state AND evict the followed-artist projection.
	 * Idempotent and order-independent — safe to call on `SignedOut` regardless
	 * of other stores' clear order. Preserves the privacy guarantee of the old
	 * `GuestService.clearAll()` sign-out path: a next visitor on a shared browser
	 * sees no follows.
	 */
	public clear(): void {
		this.clearGuestFollows()
		this.sessionLoad = null
		this.followedArtists = []
		this.hypeByArtist = new Map()
		this.logger.info('Follow state cleared')
	}

	private recordHype(artistId: string, hype: Hype): void {
		const next = new Map(this.hypeByArtist)
		next.set(artistId, hype)
		this.hypeByArtist = next
	}

	// --- Guest follow queue (localStorage-backed) ---

	/**
	 * Follow an artist in the guest queue. No-op if already followed.
	 */
	private followGuest(artist: Artist): void {
		if (hasFollow(this.guestFollowsState, artist.id)) return
		this.guestFollowsState.push({
			artist,
			hype: DEFAULT_HYPE,
			hypeSetBy: 'default',
		})
		this.persistGuestFollows()
		this.logger.info('Local artist followed', {
			id: artist.id,
			name: artist.name,
		})
	}

	/**
	 * Unfollow an artist from the guest queue.
	 */
	private unfollowGuest(id: string): void {
		const idx = this.guestFollowsState.findIndex((f) => f.artist.id === id)
		if (idx >= 0) {
			this.guestFollowsState.splice(idx, 1)
			this.persistGuestFollows()
			this.logger.info('Local artist unfollowed', { id })
		}
	}

	/**
	 * Set the hype level for a guest-followed artist (persisted to localStorage).
	 */
	private setHypeGuest(artistId: string, hype: Hype): void {
		const entry = this.guestFollowsState.find((f) => f.artist.id === artistId)
		if (entry) {
			this.recordHype(artistId, hype)
			entry.hype = hype
			// The guest's own choice, also when it equals the default level: the
			// merge then keeps it as the fan's choice.
			entry.hypeSetBy = 'fan'
			this.persistGuestFollows()
			this.logger.info('Local hype set', { artistId, hype })
		}
	}

	/**
	 * Remove a batch of followed artists from the guest queue in a SINGLE
	 * localStorage write. Used by the migration drain: persisting once per artist
	 * would be an O(n^2) byte cost (full JSON.stringify + setItem per item) on the
	 * latency-sensitive post-signup path. This drains in memory and persists once.
	 * Per-item correctness is preserved: callers pass ONLY the ids that fully
	 * migrated, so failed items remain in the queue for boot reconciliation to
	 * retry. No-op for ids absent from the queue.
	 */
	public removeGuestFollows(ids: readonly string[]): void {
		if (ids.length === 0) return
		const remove = new Set(ids)
		const before = this.guestFollowsState.length
		// Mutate in place (filter into a fresh array, then splice-replace) so
		// Aurelia's array observation still sees the change.
		const remaining = this.guestFollowsState.filter(
			(f) => !remove.has(f.artist.id),
		)
		if (remaining.length === before) return
		this.guestFollowsState.splice(
			0,
			this.guestFollowsState.length,
			...remaining,
		)
		this.persistGuestFollows()
	}

	/**
	 * Clear the guest follow queue (in-memory + persisted). Used by the
	 * `SignedOut` self-clear and the boot reconcile task. Idempotent — a no-op on
	 * an already-empty queue.
	 */
	public clearGuestFollows(): void {
		this.guestFollowsState.splice(0)
		this.persistGuestFollows()
	}

	private persistGuestFollows(): void {
		saveFollows(this.guestFollowsState)
	}

	/** Whether the per-account guest-merge receipt exists. */
	public hasReceipt(userId: string): boolean {
		return this.storage.getItem(guestMergedReceiptKey(userId)) !== null
	}

	/**
	 * Write the receipt and, the first time this account's merge finishes on
	 * this device, report how many follows it carried over (zero included).
	 * A finished merge is not reported again by a later callback or reconcile.
	 */
	private finishMerge(userId: string, mergedCount: number): void {
		if (this.hasReceipt(userId)) return
		this.writeReceipt(userId)
		this.analytics.capture(Events.GuestFollowsMerged, {
			merged_count: mergedCount,
		})
	}

	private writeReceipt(userId: string): void {
		this.storage.setItem(guestMergedReceiptKey(userId), '1')
	}

	/**
	 * Remove every per-account guest-merge receipt on sign-out. Cleared by prefix
	 * because the signed-out user's id may already be gone from memory when this
	 * handler runs (UserStore clears on the same `SignedOut`, in no fixed order).
	 * This bounds the receipt's lifetime to a
	 * single authenticated session: the within-session no-resurrection guarantee
	 * stays intact (the receipt still blocks re-migrating reverted state WHILE
	 * signed in), but a fresh guest session after sign-out can migrate again.
	 */
	private clearReceipts(): void {
		this.storage.removeByPrefix(GUEST_MERGED_RECEIPT_PREFIX)
	}
}

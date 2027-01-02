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
import {
	GUEST_FOLLOWS_KEY,
	loadFollows,
	saveFollows,
} from '../adapter/storage/guest-storage'
import { ILocalStorage } from '../adapter/storage/local-storage'
import { forgetTierExcluded } from '../adapter/storage/tier-excluded-storage'
import {
	GUEST_MERGED_RECEIPT_PREFIX,
	guestMergedReceiptKey,
	StorageKeys,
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
import { isTooManyRequests } from '../util/too-many-requests'
import { IAuthService } from './auth-service'
import { IConcertStore } from './concert-store'
import { IErrorBoundaryService } from './error-boundary-service'
import { GuestMigrationRequested } from './events/guest-migration-requested'
import { type SessionEndReason, SignedOut } from './events/signed-out'
import { IFollowPlanStore } from './follow-plan-store'
import { DailyFollowCapError, FollowLimitReachedError } from './follow-refusal'
import { IHapticService } from './haptic-service'
import { KeyedQueue } from './keyed-queue'
import { IPromptCardService } from './prompt-card-service'
import { type Change, ServerBackedMap } from './server-backed-map'

export const IFollowStore = DI.createInterface<IFollowStore>(
	'IFollowStore',
	(x) => x.singleton(FollowStore),
)

export interface IFollowStore extends FollowStore {}

/**
 * How a follow, an unfollow or a hype level ended when it did not fail.
 * `superseded`: its outcome no longer matters, because it failed after the fan
 * had made a later choice that replaces it, or was a level for a follow that
 * was refused, or the fan signed out. The caller then says nothing about it,
 * neither that it worked nor that it failed.
 */
export type SaveOutcome = 'saved' | 'superseded'

export interface SaveOptions {
	/** Send a failed call once more before the choice counts as refused. */
	secondAttempt?: boolean
}

/** Held while a tab merges the guest follows (Web Locks). */
const MERGE_LOCK = 'guest-follow-merge'

/** What belongs to one signed-in session. Sign-out puts a new one in place. */
class FollowSession {
	/** The account's follows by artist id, with the fan's unanswered choices. */
	public readonly follows = new ServerBackedMap<string, FollowedArtist>()
	/** The calls that change them, one at a time for each artist. */
	public readonly calls = new KeyedQueue<string>()
	/** The follow list read once for the session (`ensureLoaded`). */
	public load: Promise<void> | null = null
}

/**
 * Observable owner of the follow set + hype, resolving guest (localStorage) vs
 * authenticated (backend) sources INTERNALLY so callers never branch on
 * `auth.isAuthenticated`.
 *
 * Single owner of the follow slice. It owns:
 *
 *   - the follow/unfollow/setHype/listFollowed facade and the observable
 *     `follows`, `followedArtists` and `hypeByArtist`,
 *   - for a signed-in fan, what these three hold: never an answer of the server
 *     as such, but the last known server state with the fan's unanswered choices
 *     applied (`ServerBackedMap`), so a list that arrives while a choice is being
 *     saved does not take the choice back,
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
 * `GuestMigrationRequested` comes with the first load of the User in every
 * session, so a merge a crash or the network cut off is taken up again at the
 * next authenticated start ("reconcile" below).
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

	/**
	 * The fan's follows by artist id, in the order of the follow list. This and
	 * the two views of it below are replaced (never mutated) together, in
	 * `show()` only, so observers fire.
	 */
	@observable public follows: ReadonlyMap<string, FollowedArtist> = new Map()
	/** The artists of `follows`. */
	@observable public followedArtists: Artist[] = []
	/**
	 * The hype levels of `follows`. The Timetable re-derives its highlights when
	 * a level changes, for example after the app raised it for a journey or the
	 * fan undid that raise.
	 */
	@observable public hypeByArtist: ReadonlyMap<string, Hype> = new Map()
	/**
	 * How many merges of guest follows have changed the account since the app
	 * started. The merge runs beside the screen that is open, so the Timetable
	 * reads its concerts again when this grows.
	 */
	@observable public merges = 0

	/**
	 * Guest (unauthenticated) follow queue, hydrated from localStorage on
	 * construction. Mutated in place (push/splice) so Aurelia array observation
	 * still sees the change.
	 */
	// The guest follows as last read from the device, which every tab shares:
	// each change reads it again first and writes in the same synchronous step.
	private guestFollowsState: GuestFollowedArtist[] = loadFollows()
	/**
	 * The current session. Work that waits for an answer keeps the session it
	 * began in: once that one is no longer current, the fan has signed out, and
	 * the work changes nothing any more.
	 */
	private session = new FollowSession()

	constructor() {
		// GuestMigrationRequested fires on every successful authenticated callback
		// (sign-up AND returning sign-in) after the user id exists. Migration is
		// best-effort background work: a failure must not surface to the publisher
		// (auth-callback navigation), so swallow + log here. The receipt guard +
		// empty-queue no-op inside migrateGuestFollows make a redundant fire safe.
		this.ea.subscribe(
			GuestMigrationRequested,
			(event: GuestMigrationRequested) => {
				// The User is loaded: a sign-out from here on clears the follows.
				this.storage.setItem(StorageKeys.accountLoaded, '1')
				void this.migrateGuestFollows(event.userId).catch((err) => {
					this.logger.error('Guest follow migration failed', { error: err })
				})
			},
		)

		// Self-clear is synchronous and idempotent. Also drop the guest-merge
		// receipts so a fresh post-sign-out guest session can migrate NEW follows
		// again — the receipt's lifetime is one authenticated session.
		this.ea.subscribe(SignedOut, (event) => {
			// Another tab ended the session and decided what stays of the guest's.
			if (event.reason !== 'elsewhere') this.endGuestFollows(event.reason)
			this.startNewSession()
			if (event.nextAccountStored) return
			this.clearReceipts()
			clearKeptFollows()
		})

		// Another tab changed the guest follows: show them here too. In a signed-in
		// tab they change when the other tab has merged them.
		if (typeof window !== 'undefined') {
			window.addEventListener('storage', (event: StorageEvent) => {
				if (event.key !== GUEST_FOLLOWS_KEY && event.key !== null) return
				this.readGuestFollows()
				if (this.authService.isAuthenticated) {
					this.endMerge()
					return
				}
				this.show()
				this.concertStore.invalidateFollowerCache()
			})
		}
	}

	/**
	 * Follows that were never merged, because the User was never loaded, stay for
	 * the account the fan signs in with next. An account signing in over another
	 * one's session gets none of them.
	 */
	private endGuestFollows(reason: SessionEndReason): void {
		const merged = this.storage.getItem(StorageKeys.accountLoaded) !== null
		if (merged || reason === 'account_switch') this.clearGuestFollows()
		this.storage.removeItem(StorageKeys.accountLoaded)
	}

	public get followedIds(): ReadonlySet<string> {
		return new Set(this.followedArtists.map((a) => a.id))
	}

	public get followedCount(): number {
		return this.followedArtists.length
	}

	/** Whether the fan chose the hype level of at least one follow. */
	public get fanHasSetHype(): boolean {
		const follows = this.authService.isAuthenticated
			? [...this.follows.values()]
			: this.guestFollowsState
		return follows.some((f) => f.hypeSetBy === 'fan')
	}

	/**
	 * The persisted guest follow queue, read by the merge. The array is mutated
	 * in place, so this is a live reference, not a snapshot.
	 */
	public get guestFollows(): readonly GuestFollowedArtist[] {
		return this.guestFollowsState
	}

	/**
	 * Follow an artist, shown at once. A guest's follow is kept on the device, a
	 * signed-in fan's is saved by the server.
	 *
	 * At the plan's follow limit (a guest: 30) nothing is followed and a
	 * {@link FollowLimitReachedError} is thrown; the server's own refusal at the
	 * limit takes the follow back and is thrown the same way. A refusal for the
	 * daily cap of 50 new follows is thrown as a {@link DailyFollowCapError}.
	 */
	public async follow(artist: Artist): Promise<SaveOutcome> {
		if (this.follows.has(artist.id)) return 'saved'
		// Read before any wait: the fan may have moved on by the time it ends.
		const screen = followScreen(window.location.pathname)
		if (await this.atLimit()) {
			this.logger.info('Follow refused at the plan limit', {
				artist: artist.name,
			})
			throw new FollowLimitReachedError()
		}
		// A second tap may have followed it while the plan was being read.
		if (this.follows.has(artist.id)) return 'saved'
		this.errorBoundary.addBreadcrumb('action', 'follow_artist')
		this.logger.info('Following artist', { artist: artist.name })

		if (!this.authService.isAuthenticated) {
			this.followGuest(artist)
			this.show()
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
			return 'saved'
		}

		try {
			const outcome = await this.save(artist.id, followed(artist), () =>
				this.rpcClient.follow(artist.id),
			)
			if (outcome === 'superseded') return outcome
			// Confirm only once the server has it, so a failed follow never
			// delivers a false "committed" pulse.
			this.haptic.confirm()
			this.concertStore.invalidateFollowerCache()
			this.promptCards.rearm()
			this.logger.info('Artist followed', {
				followed: this.followedCount,
			})
			return outcome
		} catch (err) {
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
	 * Unfollow an artist, shown at once. A guest's is kept on the device, a
	 * signed-in fan's is saved by the server; when that fails, the artist comes
	 * back at its old place and the error is rethrown.
	 */
	public async unfollow(
		artistId: string,
		options?: SaveOptions,
	): Promise<SaveOutcome> {
		this.errorBoundary.addBreadcrumb('action', 'unfollow_artist')
		if (this.authService.isAuthenticated) {
			const outcome = await this.save(
				artistId,
				() => undefined,
				() => this.rpcClient.unfollow(artistId),
				options,
			)
			if (outcome === 'superseded') return outcome
			// The fan's own choice: a guest follow still waiting for the merge must
			// not follow the artist again.
			this.removeGuestFollows([artistId])
		} else {
			const removed = this.unfollowGuest(artistId)
			this.show()
			if (removed) {
				// A signed-in unfollow is reported by the server; a guest's is not.
				this.analytics.capture(Events.ArtistUnfollowGuest, {
					artist_id: artistId,
					followed_count: this.guestFollowsState.length,
				})
			}
		}
		// Only after the removal has committed, so a refused one neither pulses
		// nor drops anything.
		forgetTierExcluded(artistId)
		this.haptic.confirm()
		this.concertStore.invalidateFollowerCache()
		return 'saved'
	}

	/**
	 * Reads the follow list into `follows` once per signed-in session: later
	 * calls reuse the read under way or done. Started at boot by
	 * `FollowPrefetchTask`, so Discovery usually finds it ready instead of
	 * waiting a round trip before choosing seeds. A failed read is retried by the
	 * next call. A guest's persisted queue is read each time, and `follows` holds
	 * it before this returns.
	 */
	public ensureLoaded(): Promise<void> {
		if (!this.authService.isAuthenticated) return this.listFollowed()
		const session = this.session
		session.load ??= this.listFollowed().catch((err: unknown) => {
			session.load = null
			throw err
		})
		return session.load
	}

	/**
	 * Read the follow list into `follows`: a guest's from the device, a signed-in
	 * fan's from the server. It returns nothing, so that no caller shows the
	 * server's answer without the choices still being saved: read `follows`.
	 */
	public async listFollowed(signal?: AbortSignal): Promise<void> {
		if (!this.authService.isAuthenticated) {
			this.show()
			return
		}
		const session = this.session
		const read = session.follows.beginRead()
		let list: FollowedArtist[]
		try {
			list = await this.rpcClient.list(signal)
		} catch (err) {
			session.follows.failRead(read)
			throw err
		}
		session.follows.answerRead(read, new Map(list.map((f) => [f.artist.id, f])))
		if (session !== this.session) return
		this.show()
		this.keepSaved()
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
		await this.listFollowed()
		const after = this.hypeByArtist.get(artistId)
		if (after !== before) this.concertStore.invalidateFollowerCache()
		return after
	}

	/**
	 * The signed-in fan's followed artists as the server was last known to hold
	 * them, kept on this device; empty for a guest or when nothing is kept. A hint for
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
	 * Set the hype level of a followed artist, shown at once. A guest's is kept
	 * on the device, a signed-in fan's is saved by the server; when that fails,
	 * the last saved level shows again and the error is rethrown.
	 */
	public async setHype(
		artistId: string,
		hype: Hype,
		options?: SaveOptions,
	): Promise<SaveOutcome> {
		if (!this.authService.isAuthenticated) {
			const changed = this.setHypeGuest(artistId, hype)
			this.show()
			if (changed) {
				// A signed-in change is reported by the server; a guest's is not.
				this.analytics.capture(Events.ArtistHypeChangeGuest, {
					artist_id: artistId,
					hype,
				})
			}
			this.promptCards.rearm()
			return 'saved'
		}
		const outcome = await this.save(
			artistId,
			atLevel(hype),
			() => this.rpcClient.setHype(artistId, hype),
			{ ...options, partial: true },
		)
		if (outcome === 'superseded') return outcome
		// The fan's own choice: a guest level still waiting for the merge must not
		// replace it.
		this.removeGuestFollows([artistId])
		this.promptCards.rearm()
		// Hype is rendered from the follower-scoped concert list, so a successful
		// change must invalidate it (after the RPC succeeds) or the timetable would
		// paint the old hype lane from cache for up to the stale window.
		this.concertStore.invalidateFollowerCache()
		return outcome
	}

	/**
	 * Shows a signed-in fan's choice at once and sends it after the calls about
	 * the same artist that are still under way. The choice stays shown until the
	 * server has accepted it or refused its last attempt; a refusal is thrown.
	 */
	private save(
		artistId: string,
		change: Change<FollowedArtist>,
		send: () => Promise<void>,
		{
			secondAttempt = false,
			partial = false,
		}: SaveOptions & { partial?: boolean } = {},
	): Promise<SaveOutcome> {
		const session = this.session
		const { follows } = session
		const choice = follows.start(artistId, change, { partial })
		this.show()
		return session.calls.run(artistId, async () => {
			let attemptsLeft = secondAttempt ? 2 : 1
			// A level goes with the follow it was picked on when that is refused.
			while (session === this.session && follows.isPending(choice)) {
				attemptsLeft--
				try {
					await send()
				} catch (err) {
					const superseded = follows.isReplaced(choice)
					// A refused call is not sent again at once.
					if (attemptsLeft > 0 && !superseded && !isTooManyRequests(err)) {
						this.logger.warn('Saving a follow choice failed, trying again', {
							artistId,
							error: err,
						})
						continue
					}
					follows.refuse(choice)
					if (session !== this.session || superseded) break
					this.show()
					throw err
				}
				follows.accept(choice)
				if (session !== this.session) break
				this.show()
				this.keepSaved()
				return 'saved'
			}
			return 'superseded'
		})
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
	 * item) to avoid an O(n^2) write storm on the sign-up hot path. Safe to
	 * call multiple times for the same account (backend Follow/SetHype are
	 * idempotent; the receipt makes the queue-level migration exactly-once).
	 */
	public async migrateGuestFollows(userId: string): Promise<void> {
		const session = this.session
		// One tab at a time: every tab loads the account after a sign-in, and one
		// that waited finds the queue drained.
		await navigator.locks.request(MERGE_LOCK, async () => {
			const sent = await this.mergeGuestFollows(session, userId)
			if (sent && session === this.session) this.endMerge()
		})
	}

	/** Lists read while the merge ran lack the artists saved after them. */
	private endMerge(): void {
		this.concertStore.invalidateFollowerCache()
		this.merges++
	}

	/** Resolves to whether a Follow was sent. */
	private async mergeGuestFollows(
		session: FollowSession,
		userId: string,
	): Promise<boolean> {
		// Signed out while another tab held the lock.
		if (session !== this.session) return false
		// Snapshot the queue up-front; the drain is applied once at the end.
		this.readGuestFollows()
		const queue = [...this.guestFollowsState]
		// A receipt with follows left: clearing them failed after the merge. The
		// fan may have undone some since, so they are not followed again.
		if (queue.length > 0 && this.hasReceipt(userId)) {
			this.logger.info('Clearing guest follows an earlier merge left', {
				userId,
				residual: queue.length,
			})
			this.clearGuestFollows()
			return false
		}
		if (queue.length === 0) {
			// Nothing to migrate, but still record that this account has been
			// reconciled so a later residual-queue reconcile clears without
			// re-migrating.
			this.finishMerge(userId, 0)
			return false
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
		let sent = false
		for (const follow of queue) {
			const { id, name } = follow.artist
			try {
				const followSent = await this.mergeCall(
					session,
					id,
					followed(follow.artist),
					() => this.rpcClient.follow(id),
				)
				if (!followSent) continue
				sent = true
			} catch (err) {
				if (
					err instanceof ConnectError &&
					err.code === Code.FailedPrecondition
				) {
					this.logger.info('Guest follow dropped at the account limit', {
						id,
						name,
					})
					droppedIds.push(id)
					continue
				}
				// A refusal for the daily cap (ResourceExhausted) stays in the
				// queue like any other failure, for a later authenticated start.
				allMigrated = false
				this.logger.warn('Failed to follow artist during migration', {
					id,
					name,
					error: err,
				})
				continue
			}

			// Merge a hype level the guest set (including the default level, so a
			// chosen Nearby is kept as the fan's choice) before counting the item
			// as migrated. A level the guest never set is not sent, so it does
			// not overwrite the account's level for an artist it already follows.
			// A SetHype failure means the item is NOT fully migrated: leave it in
			// the queue (do not drain) and defer the receipt so reconcile retries
			// it — otherwise the guest's level would be lost forever once the
			// receipt suppresses re-migration.
			if (follow.hypeSetBy === 'fan') {
				try {
					await this.mergeCall(session, id, atLevel(follow.hype), () =>
						this.rpcClient.setHype(id, follow.hype),
					)
				} catch (err) {
					allMigrated = false
					this.logger.warn('Failed to set hype during migration', {
						artistId: id,
						hype: follow.hype,
						error: err,
					})
					continue
				}
			}

			migratedIds.push(id)
		}

		// Signed out meanwhile: the guest data and the receipts now belong to
		// whoever uses the app next.
		if (session !== this.session) return false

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
		return sent
	}

	/**
	 * Sends one call of the merge after the calls about the same artist that are
	 * still under way, and shows its result. False when nothing was sent: the fan
	 * signed out, or their own choice took the artist out of the guest follows.
	 */
	private mergeCall(
		session: FollowSession,
		artistId: string,
		change: Change<FollowedArtist>,
		send: () => Promise<void>,
	): Promise<boolean> {
		return session.calls.run(artistId, async () => {
			if (session !== this.session) return false
			this.readGuestFollows()
			if (!hasFollow(this.guestFollowsState, artistId)) return false
			await send()
			session.follows.accept(session.follows.start(artistId, change))
			if (session === this.session) {
				this.show()
				this.keepSaved()
			}
			return true
		})
	}

	/**
	 * Clear the guest follow state AND what is shown of the signed-in session,
	 * and start a new session: answers still on their way belong to the old one.
	 * Idempotent and order-independent — safe to call on `SignedOut` regardless
	 * of other stores' clear order. Preserves the privacy guarantee of the old
	 * `GuestService.clearAll()` sign-out path: a next visitor on a shared browser
	 * sees no follows.
	 */
	public clear(): void {
		this.clearGuestFollows()
		this.startNewSession()
	}

	private startNewSession(): void {
		this.session = new FollowSession()
		this.show()
		this.logger.info('Follow state cleared')
	}

	/**
	 * Puts the current follows where the screens read them: a guest's from the
	 * device, a signed-in fan's from the session. The same follows again are not
	 * put there, so a choice that is accepted redraws nothing.
	 */
	private show(): void {
		const next = this.authService.isAuthenticated
			? this.session.follows.value
			: new Map(this.guestFollowsState.map((f) => [f.artist.id, { ...f }]))
		if (sameFollows(this.follows, next)) return
		this.follows = next
		this.followedArtists = [...next.values()].map((f) => f.artist)
		this.hypeByArtist = new Map([...next].map(([id, f]) => [id, f.hype]))
		this.concertStore.forgetRendered()
	}

	/**
	 * Keeps the follows the server holds on the device, for the next start:
	 * without the unanswered choices, which it may still refuse, and only once
	 * the whole list is known.
	 */
	private keepSaved(): void {
		const sub = this.authService.user?.profile.sub
		const { saved } = this.session.follows
		if (!sub || !saved) return
		saveKeptFollows(
			sub,
			[...saved.values()].map((f) => f.artist),
		)
	}

	// --- Guest follow queue (localStorage-backed) ---

	/**
	 * Follow an artist in the guest queue. No-op if already followed.
	 */
	private followGuest(artist: Artist): void {
		this.readGuestFollows()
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
	 * Unfollow an artist from the guest queue. False when it held none.
	 */
	private unfollowGuest(id: string): boolean {
		this.readGuestFollows()
		const idx = this.guestFollowsState.findIndex((f) => f.artist.id === id)
		if (idx < 0) return false
		this.guestFollowsState.splice(idx, 1)
		this.persistGuestFollows()
		this.logger.info('Local artist unfollowed', { id })
		return true
	}

	/**
	 * Set the hype level for a guest-followed artist (persisted to localStorage).
	 * False when nothing changed: the guest had chosen that level before, or does
	 * not follow the artist.
	 */
	private setHypeGuest(artistId: string, hype: Hype): boolean {
		this.readGuestFollows()
		const entry = this.guestFollowsState.find((f) => f.artist.id === artistId)
		if (!entry) return false
		if (entry.hype === hype && entry.hypeSetBy === 'fan') return false
		entry.hype = hype
		// The guest's own choice, also when it equals the default level: the
		// merge then keeps it as the fan's choice.
		entry.hypeSetBy = 'fan'
		this.persistGuestFollows()
		this.logger.info('Local hype set', { artistId, hype })
		return true
	}

	/**
	 * Remove a batch of followed artists from the guest queue in a SINGLE
	 * localStorage write. Used by the migration drain: persisting once per artist
	 * would be an O(n^2) byte cost (full JSON.stringify + setItem per item) on the
	 * latency-sensitive sign-up path. This drains in memory and persists once.
	 * Per-item correctness is preserved: callers pass ONLY the ids that fully
	 * migrated, so failed items remain in the queue for boot reconciliation to
	 * retry. No-op for ids absent from the queue.
	 */
	public removeGuestFollows(ids: readonly string[]): void {
		if (ids.length === 0) return
		this.readGuestFollows()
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
	 * `SignedOut` self-clear and the merge. Idempotent: a no-op on an
	 * already-empty queue.
	 */
	public clearGuestFollows(): void {
		this.guestFollowsState.splice(0)
		this.persistGuestFollows()
	}

	private readGuestFollows(): void {
		this.guestFollowsState = loadFollows()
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

/** A follow: at the server's default level, unless the artist is followed. */
function followed(artist: Artist): Change<FollowedArtist> {
	return (current) =>
		current ?? { artist, hype: DEFAULT_HYPE, hypeSetBy: 'default' }
}

/** A level the fan chose: nothing to set when the artist is not followed. */
function atLevel(hype: Hype): Change<FollowedArtist> {
	return (current) => current && { ...current, hype, hypeSetBy: 'fan' }
}

/**
 * Whether both hold the same follows in the same order. Compared by content:
 * every answer of the server is made of new objects.
 */
function sameFollows(
	a: ReadonlyMap<string, FollowedArtist>,
	b: ReadonlyMap<string, FollowedArtist>,
): boolean {
	const content = (follows: ReadonlyMap<string, FollowedArtist>) =>
		JSON.stringify([...follows.values()])
	return a.size === b.size && content(a) === content(b)
}

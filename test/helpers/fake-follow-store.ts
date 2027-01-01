import { observable } from 'aurelia'

import type { Artist } from '../../src/entities/artist'
import type {
	FollowedArtist,
	GuestFollowedArtist,
	Hype,
} from '../../src/entities/follow'
import type { SaveOptions, SaveOutcome } from '../../src/services/follow-store'

/** What the fake store saves to and reads from; a rejected call is refused. */
export interface FollowSource {
	listFollowed?: (signal?: AbortSignal) => Promise<FollowedArtist[]>
	unfollow?: (artistId: string) => Promise<unknown>
	setHype?: (artistId: string, hype: Hype) => Promise<unknown>
	guestFollows?: readonly Pick<GuestFollowedArtist, 'hypeSetBy'>[]
}

/**
 * Stands in for `FollowStore` where a screen is tested on its own: it holds
 * the follows as the screens read them, shows a choice at once and takes it
 * back when `source` refuses it. How overlapping calls end is the real store's
 * matter and tested with it.
 */
export class FakeFollowStore {
	@observable public follows: ReadonlyMap<string, FollowedArtist> = new Map()
	@observable public followedArtists: Artist[] = []
	@observable public hypeByArtist: ReadonlyMap<string, Hype> = new Map()

	constructor(private readonly source: FollowSource = {}) {}

	public get guestFollows() {
		return this.source.guestFollows ?? []
	}

	public get fanHasSetHype(): boolean {
		return [...this.follows.values(), ...this.guestFollows].some(
			(f) => f.hypeSetBy === 'fan',
		)
	}

	public get followedCount(): number {
		return this.follows.size
	}

	public get followedIds(): ReadonlySet<string> {
		return new Set(this.follows.keys())
	}

	public listFollowed = async (signal?: AbortSignal): Promise<void> => {
		this.show((await this.source.listFollowed?.(signal)) ?? [])
	}

	public unfollow = (
		artistId: string,
		options?: SaveOptions,
	): Promise<SaveOutcome> =>
		this.save(
			[...this.follows.values()].filter((f) => f.artist.id !== artistId),
			() => this.source.unfollow?.(artistId),
			options,
		)

	public setHype = (
		artistId: string,
		hype: Hype,
		options?: SaveOptions,
	): Promise<SaveOutcome> =>
		this.save(
			[...this.follows.values()].map((f) =>
				f.artist.id === artistId ? { ...f, hype, hypeSetBy: 'fan' } : f,
			),
			() => this.source.setHype?.(artistId, hype),
			options,
		)

	/** Puts `follows` in place, as an answer of the server does. */
	public show(follows: readonly FollowedArtist[]): void {
		this.follows = new Map(follows.map((f) => [f.artist.id, f]))
		this.followedArtists = follows.map((f) => f.artist)
		this.hypeByArtist = new Map(follows.map((f) => [f.artist.id, f.hype]))
	}

	private async save(
		next: FollowedArtist[],
		send: () => Promise<unknown> | undefined,
		{ secondAttempt = false }: SaveOptions = {},
	): Promise<SaveOutcome> {
		const before = [...this.follows.values()]
		this.show(next)
		try {
			await send()?.catch((err: unknown) => {
				if (!secondAttempt) throw err
				return send()
			})
		} catch (err) {
			this.show(before)
			throw err
		}
		return 'saved'
	}
}

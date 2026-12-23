import { DI, resolve } from 'aurelia'

import { IArtistRpcClient } from '../adapter/rpc/client/artist-client'
import { ICatalogArtistRpcClient } from '../adapter/rpc/client/catalog-artist-client'
import type { Artist } from '../entities/artist'
import type { CatalogArtist } from '../entities/catalog-artist'
import { CachedResource } from './cache/cached-resource'

export const IArtistStore = DI.createInterface<IArtistStore>(
	'IArtistStore',
	(x) => x.singleton(ArtistStore),
)

export interface IArtistStore extends ArtistStore {}

interface TopInput {
	country: string
	limit: number
}

/**
 * Artist read repository. Caches the global top-artists pool (`listTop`) via the
 * shared SWR primitive so Discovery reuses the cached raw RPC without a refetch,
 * while `listSimilar` and `search` stay uncached pass-throughs (per-artist
 * one-shots / always-fresh search).
 *
 * This holds ONLY the raw-RPC SWR cache. The display bubble field and its
 * in-session persistence are owned by `ArtistBubbleStore` (the single field
 * cache) — this store no longer keeps a second bubble snapshot.
 *
 * The cache key MUST include `country + limit`: the discovery flow requests
 * `listTop` with different limits (`MAX_BUBBLES` vs `MAX_BUBBLES / seedCount`), so
 * a `country`-only key would serve the wrong result size.
 */
export class ArtistStore {
	private readonly rpcClient = resolve(IArtistRpcClient)
	private readonly catalogClient = resolve(ICatalogArtistRpcClient)

	private readonly top = new CachedResource<TopInput, Artist[]>(
		({ country, limit }) => `${country}|${limit}`,
		({ country, limit }) => this.rpcClient.listTop(country, limit),
	)

	// The most recently requested top-pool input, so PWA resume can refresh the
	// pool the user is actually looking at (any country/limit), not just the
	// base pool.
	private lastTopInput: TopInput | null = null

	/**
	 * The artists with upcoming concerts, those in the country first, cached
	 * per `country + limit`.
	 */
	public async listTop(country: string, limit: number): Promise<Artist[]> {
		this.lastTopInput = { country, limit }
		return this.top.read({ country, limit })
	}

	/**
	 * Force a background refresh of the most recently requested top-artists pool
	 * (PWA resume). No-op when nothing has been requested yet.
	 */
	public async revalidateLastTop(): Promise<Artist[] | undefined> {
		if (!this.lastTopInput) return undefined
		return this.top.revalidate(this.lastTopInput)
	}

	/** Uncached pass-through: per-artist one-shot (see the audit — ~zero cache hits). */
	public async listSimilar(artistId: string, limit: number): Promise<Artist[]> {
		return this.rpcClient.listSimilar(artistId, limit)
	}

	/** Uncached pass-through: search must stay network-first (TIER 3). */
	public async search(query: string, signal: AbortSignal): Promise<Artist[]> {
		return this.rpcClient.search(query, signal)
	}

	/** Uncached pass-through: the namesakes recorded for an Ambiguous artist. */
	public async listNamesakes(artistId: string): Promise<CatalogArtist[]> {
		return this.catalogClient.listByArtist(artistId)
	}

	/** Uncached pass-through: the artist a fan chose among the namesakes. */
	public async chooseNamesake(artistId: string, mbid: string): Promise<Artist> {
		return this.rpcClient.chooseNamesake(artistId, mbid)
	}
}

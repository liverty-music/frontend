import { CatalogArtistService } from '@buf/liverty-music_schema.bufbuild_es/liverty_music/rpc/catalog_artist/v1/catalog_artist_service_pb.js'
import { type Client, createClient } from '@connectrpc/connect'
import { DI, ILogger, resolve } from 'aurelia'

import { IAppConfig } from '../../../config/app-config'
import type { CatalogArtist } from '../../../entities/catalog-artist'
import { IAuthService } from '../../../services/auth-service'
import { createTransport } from '../../../services/grpc-transport'
import { catalogArtistFrom } from '../mapper/artist-mapper'

export const ICatalogArtistRpcClient =
	DI.createInterface<ICatalogArtistRpcClient>('ICatalogArtistRpcClient', (x) =>
		x.singleton(CatalogArtistRpcClient),
	)

export interface ICatalogArtistRpcClient extends CatalogArtistRpcClient {}

/** The fan CatalogArtistService, which needs no sign-in. */
export class CatalogArtistRpcClient {
	private readonly client: Client<typeof CatalogArtistService>

	constructor() {
		const transport = createTransport(
			resolve(IAuthService),
			resolve(ILogger).scopeTo('Transport'),
			resolve(IAppConfig),
		)
		this.client = createClient(CatalogArtistService, transport)
	}

	/** The namesakes recorded for an Ambiguous artist, in the recorded order. */
	public async listByArtist(artistId: string): Promise<CatalogArtist[]> {
		const resp = await this.client.listByArtist({
			artistId: { value: artistId },
		})
		return resp.catalogArtists.map(catalogArtistFrom)
	}
}

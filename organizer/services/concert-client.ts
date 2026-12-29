import { ConcertService } from '@buf/liverty-music_schema.bufbuild_es/liverty_music/rpc/organizer/concert/v1/concert_service_pb.js'
import { createClient } from '@connectrpc/connect'
import { DI, ILogger, resolve } from 'aurelia'

import { IAppConfig } from '../../shared/config/app-config'
import {
	resolveConcerts,
	type ResolvedConcert,
} from '../../shared/lib/concert/resolve-concert'
import { IAuthService } from '../../shared/services/auth-service'
import { IConsoleLanguage } from '../i18n/console-language'
import { createOrganizerTransport } from './organizer-transport'
import type { CalendarDate } from './series-client'

export const IConcertClient = DI.createInterface<IConcertClient>(
	'IConcertClient',
	(x) => x.singleton(ConcertClient),
)

export interface IConcertClient extends ConcertClient {}

/**
 * Organizer-local wrapper around the generated organizer `ConcertService`
 * client: the discovered concerts at a map place on a date, so the member can
 * say whether the date being prepared is one of them.
 */
export class ConcertClient {
	private readonly logger = resolve(ILogger).scopeTo('ConcertClient')
	private readonly client = createClient(
		ConcertService,
		createOrganizerTransport(
			resolve(IAuthService),
			resolve(ILogger).scopeTo('OrganizerTransport'),
			resolve(IAppConfig),
			resolve(IConsoleLanguage),
		),
	)

	/** The discovered concerts there, earliest first, those without a start last. */
	public async listByPlace(
		placeId: string,
		date: CalendarDate,
		signal?: AbortSignal,
	): Promise<ResolvedConcert[]> {
		try {
			const response = await this.client.listByPlace(
				{ placeId: { value: placeId }, localDate: { value: date } },
				{ signal },
			)
			return resolveConcerts(response)
		} catch (err) {
			if (!signal?.aborted) {
				this.logger.warn('listByPlace failed', { placeId, error: err })
			}
			throw err
		}
	}
}

import { DI, ILogger, resolve } from 'aurelia'
import { timetableReadiness } from '../constants/onboarding'
import { isFromTodayInJapan } from '../lib/time-format/time-format'
import { IConcertStore } from './concert-store'
import { IFollowStore } from './follow-store'
import { IOnboardingService } from './onboarding-service'

export const ITimetableReadinessService =
	DI.createInterface<ITimetableReadinessService>(
		'ITimetableReadinessService',
		(x) => x.singleton(TimetableReadinessService),
	)

export interface ITimetableReadinessService extends TimetableReadinessService {}

/**
 * How close an onboarding fan's timetable is to ready. Discovery shows it as
 * the onboarding progress, and the navigation bar holds the Timetable tab
 * until it is complete, so both read it from here.
 */
export class TimetableReadinessService {
	private readonly follows = resolve(IFollowStore)
	private readonly concerts = resolve(IConcertStore)
	private readonly onboarding = resolve(IOnboardingService)
	private readonly logger = resolve(ILogger).scopeTo(
		'TimetableReadinessService',
	)

	/** Followed artists a lookup found no concert to come for. */
	private readonly none = new Set<string>()

	/** From 0 to 1, as far as the concert lookups made so far say. */
	public get readiness(): number {
		return timetableReadiness(
			this.follows.followedCount,
			this.concerts.artistsWithConcertsCount,
		)
	}

	/** The Timetable tab opens: onboarding is over, or the timetable is ready. */
	public get isReady(): boolean {
		return !this.onboarding.isOnboarding || this.readiness >= 1
	}

	/**
	 * Make the lookups {@link readiness} still misses. They are kept in memory
	 * only, so after a page load nothing is known until they are made again.
	 */
	public async refresh(): Promise<void> {
		try {
			await this.follows.ensureLoaded()
		} catch (error) {
			this.logger.warn('Failed to load follows for the readiness', { error })
		}
		await Promise.all(
			this.follows.followedArtists
				.filter(
					(a) =>
						!this.concerts.artistsWithConcerts.has(a.id) &&
						!this.none.has(a.id),
				)
				.map((a) => this.lookUp(a.id)),
		)
	}

	/**
	 * Look up whether `artistId` has a concert still to come, and count it if
	 * so. A failed lookup counts nothing and is logged.
	 */
	public async lookUp(artistId: string): Promise<boolean> {
		try {
			// The lookup returns past concerts too: only one still to come counts.
			const upcoming = (await this.concerts.listByArtist(artistId)).some((c) =>
				isFromTodayInJapan(c.event?.localDate?.value),
			)
			if (upcoming) this.concerts.addArtistWithConcerts(artistId)
			else this.none.add(artistId)
			return upcoming
		} catch (error) {
			this.logger.warn('Concert search failed for artist', { artistId, error })
			return false
		}
	}
}

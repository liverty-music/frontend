import type { I18N } from '@aurelia/i18n'
import type { IEventAggregator } from 'aurelia'

import { Snack } from '../../shared/ui/snack-bar/snack'
import type { Artist } from '../entities/artist'

/**
 * The fan already follows as many artists as the plan allows (a guest: 30):
 * the follow was not made, before or after the server refused it.
 */
export class FollowLimitReachedError extends Error {
	public constructor(cause?: unknown) {
		super('the follow limit of the plan is reached', { cause })
		this.name = 'FollowLimitReachedError'
	}
}

/** The fan has newly followed 50 artists today; the server refused the follow. */
export class DailyFollowCapError extends Error {
	public constructor(cause?: unknown) {
		super('the daily follow cap is reached', { cause })
		this.name = 'DailyFollowCapError'
	}
}

/**
 * Open the follow-limit sheet for the artist whose follow was refused at the
 * limit. Published by every follow control; the shell-hosted sheet listens.
 */
export class FollowLimitReached {
	public constructor(public readonly artist: Artist) {}
}

/**
 * The artist the follow-limit sheet opened for was followed after the fan
 * paid for a bigger plan. A control that hid or undid the follow updates
 * itself (Discovery takes the bubble out of the field).
 */
export class ArtistFollowedAfterUpgrade {
	public constructor(public readonly artist: Artist) {}
}

/**
 * Report a refused follow the way every follow control does: at the limit the
 * follow-limit sheet opens for the artist; at the daily cap a snack says so.
 * Returns false for any other error, which the control reports itself.
 */
export function reportFollowRefusal(
	err: unknown,
	artist: Artist,
	ea: IEventAggregator,
	i18n: I18N,
): boolean {
	if (err instanceof FollowLimitReachedError) {
		ea.publish(new FollowLimitReached(artist))
		return true
	}
	if (err instanceof DailyFollowCapError) {
		ea.publish(new Snack(i18n.tr('followLimit.dailyCap'), 'info'))
		return true
	}
	return false
}

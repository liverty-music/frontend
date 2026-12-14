import type { Hype } from '../../../entities/follow'
import type { TierLevel } from '../share/tier-image'

/** The rows of the Tier view, top to bottom. */
export type TierRowKey = 'away' | 'nearby' | 'home' | 'excluded'

export const TIER_ROW_KEYS: readonly TierRowKey[] = [
	'away',
	'nearby',
	'home',
	'excluded',
]

export function isTierLevel(row: TierRowKey): row is TierLevel {
	return row !== 'excluded'
}

/**
 * The row an artist stands in: its hype level's, unless the fan keeps it off
 * the image, and every artist at Watch is off the image.
 */
export function tierRowOf(
	artist: { id: string; hype: Hype },
	excluded: ReadonlySet<string>,
): TierRowKey {
	if (artist.hype === 'watch' || excluded.has(artist.id)) return 'excluded'
	return artist.hype
}

/** Splits `items` into the four rows, keeping their order. */
export function groupByTierRow<T>(
	items: readonly T[],
	idOf: (item: T) => string,
	hypeOf: (item: T) => Hype,
	excluded: ReadonlySet<string>,
): Record<TierRowKey, T[]> {
	const rows: Record<TierRowKey, T[]> = {
		away: [],
		nearby: [],
		home: [],
		excluded: [],
	}
	for (const item of items) {
		rows[tierRowOf({ id: idOf(item), hype: hypeOf(item) }, excluded)].push(item)
	}
	return rows
}

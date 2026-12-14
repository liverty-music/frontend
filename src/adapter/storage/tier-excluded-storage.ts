import { StorageKeys } from '../../constants/storage-keys'

/**
 * The ids of the artists the fan keeps off the tier list image. An absent,
 * unreadable or malformed record means none.
 */
export function loadTierExcluded(): Set<string> {
	try {
		const raw = localStorage.getItem(StorageKeys.tierExcluded)
		const parsed: unknown = raw ? JSON.parse(raw) : []
		return new Set(
			Array.isArray(parsed)
				? parsed.filter((id): id is string => typeof id === 'string')
				: [],
		)
	} catch {
		return new Set()
	}
}

export function saveTierExcluded(ids: ReadonlySet<string>): void {
	try {
		localStorage.setItem(StorageKeys.tierExcluded, JSON.stringify([...ids]))
	} catch {
		// Nothing to keep on this device.
	}
}

/** An unfollowed artist is forgotten: it stays on no list. */
export function forgetTierExcluded(artistId: string): void {
	const ids = loadTierExcluded()
	if (ids.delete(artistId)) saveTierExcluded(ids)
}

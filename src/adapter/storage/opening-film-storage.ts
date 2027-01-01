import { StorageKeys } from '../../constants/storage-keys'

/** The two opening films Welcome compares; a device is assigned one of them. */
export type AssignedFilm = 'beam' | 'signal'

/**
 * The opening film this device is assigned to. Anything but one of the two
 * films (an absent key, an unknown value, or a storage that cannot be read, as
 * in a private window) yields null.
 */
export function loadAssignedFilm(): AssignedFilm | null {
	try {
		const film = localStorage.getItem(StorageKeys.welcomeOpeningFilm)
		return film === 'beam' || film === 'signal' ? film : null
	} catch {
		return null
	}
}

/** Keep the assignment for the next visit; an unwritable storage keeps nothing. */
export function saveAssignedFilm(film: AssignedFilm): void {
	try {
		localStorage.setItem(StorageKeys.welcomeOpeningFilm, film)
	} catch {
		// Nothing to keep on this device: the next visit is assigned a film again.
	}
}

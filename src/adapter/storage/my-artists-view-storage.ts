import { StorageKeys } from '../../constants/storage-keys'

/** The two views of My Artists: the list with the 🔥 dots and the Tier view. */
export type MyArtistsView = 'list' | 'tier'

/**
 * The My Artists view the fan used last on this device. Anything but an
 * explicit `'tier'` (an absent key, an unknown value, or a storage that cannot
 * be read, as in a private window) yields the list.
 */
export function loadMyArtistsView(): MyArtistsView {
	try {
		return localStorage.getItem(StorageKeys.myArtistsView) === 'tier'
			? 'tier'
			: 'list'
	} catch {
		return 'list'
	}
}

/** Remember the view for the next visit; an unwritable storage keeps nothing. */
export function saveMyArtistsView(view: MyArtistsView): void {
	try {
		localStorage.setItem(StorageKeys.myArtistsView, view)
	} catch {
		// Nothing to keep on this device.
	}
}

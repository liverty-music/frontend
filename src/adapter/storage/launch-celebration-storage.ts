import { StorageKeys } from '../../constants/storage-keys'

/**
 * Whether this device has celebrated its first launch from the home screen.
 * An unreadable storage (a private window) reads as celebrated, so a fan whose
 * flag cannot be kept is not celebrated at every launch.
 */
export function hasCelebratedLaunch(): boolean {
	try {
		return localStorage.getItem(StorageKeys.launchCelebrated) === 'true'
	} catch {
		return true
	}
}

/** Record the celebration, once per device. */
export function markLaunchCelebrated(): void {
	try {
		localStorage.setItem(StorageKeys.launchCelebrated, 'true')
	} catch {
		// Nothing to keep on this device.
	}
}

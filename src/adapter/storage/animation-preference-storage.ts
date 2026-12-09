import { StorageKeys } from '../../constants/storage-keys'

/** The fan's choice for the decorative motion, or null before they choose. */
export function loadAnimation(): boolean | null {
	const stored = localStorage.getItem(StorageKeys.animation)
	if (stored === 'on') return true
	return stored === 'off' ? false : null
}

/** Persist the fan's choice for the decorative motion. */
export function saveAnimation(enabled: boolean): void {
	localStorage.setItem(StorageKeys.animation, enabled ? 'on' : 'off')
}

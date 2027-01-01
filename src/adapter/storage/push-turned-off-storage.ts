import { StorageKeys } from '../../constants/storage-keys'

/**
 * That the fan turned notifications off on this browser, so the app does not
 * subscribe it again by itself. It says nothing about whether the browser is
 * subscribed, and it ends with the session.
 */
export function loadPushTurnedOff(): boolean {
	return localStorage.getItem(StorageKeys.pushTurnedOff) !== null
}

export function savePushTurnedOff(turnedOff: boolean): void {
	if (turnedOff) localStorage.setItem(StorageKeys.pushTurnedOff, '1')
	else localStorage.removeItem(StorageKeys.pushTurnedOff)
}

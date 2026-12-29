/**
 * Persistence adapter for when the app last reloaded itself because a screen's
 * files could not be loaded.
 *
 * sessionStorage: the record only has to outlive that reload, in that tab.
 */

const KEY = 'preload-reload-time'

/** When this tab last reloaded for missing files, in epoch milliseconds. */
export function loadPreloadReloadTime(): number | null {
	try {
		const value = sessionStorage.getItem(KEY)
		return value === null ? null : Number(value)
	} catch {
		return null
	}
}

/**
 * Remember the reload. False when the browser refuses the write: without the
 * record a reload that does not help would repeat forever.
 */
export function savePreloadReloadTime(time: number): boolean {
	try {
		sessionStorage.setItem(KEY, String(time))
		return true
	} catch {
		return false
	}
}

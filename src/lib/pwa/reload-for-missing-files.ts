import {
	loadPreloadReloadTime,
	savePreloadReloadTime,
} from '../../adapter/storage/preload-reload-storage'

/** A second failure this soon after a reload means reloading does not help. */
const RELOAD_AGAIN_AFTER_MS = 60_000

type ReloadableWindow = {
	navigator: { onLine: boolean }
	location: { reload(): void }
}

/**
 * Reload the app because a file it needs now cannot be loaded.
 *
 * A release removes the previous release's hashed files, so a page opened
 * before it asks for files that are gone; the reload gets the current release.
 *
 * At most once a minute, and not while offline: a reload cannot help there, and
 * the failure reaches the screen's own error message instead.
 */
export function reloadForMissingFiles(win: ReloadableWindow = window): void {
	if (!win.navigator.onLine) return
	const last = loadPreloadReloadTime()
	if (last !== null && Date.now() - last < RELOAD_AGAIN_AFTER_MS) return
	if (!savePreloadReloadTime(Date.now())) return
	win.location.reload()
}

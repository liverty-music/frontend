import {
	loadPreloadReloadTime,
	savePreloadReloadTime,
} from '../../adapter/storage/preload-reload-storage'

/** A second failure this soon after a reload means reloading does not help. */
const RELOAD_AGAIN_AFTER_MS = 60_000

type ReloadableWindow = {
	addEventListener(type: string, listener: () => void): void
	navigator: { onLine: boolean }
	location: { reload(): void }
}

/**
 * Reload the app when the script or style of a screen cannot be loaded.
 *
 * A release removes the previous release's hashed files, so a page opened
 * before it asks for files that are gone; the reload gets the current release.
 * Vite reports the failure as `vite:preloadError`
 * (https://vite.dev/guide/build.html#load-error-handling).
 *
 * At most once a minute, and not while offline: a reload cannot help there, and
 * the failure reaches the screen's own error message instead.
 */
export function reloadOnPreloadError(win: ReloadableWindow = window): void {
	win.addEventListener('vite:preloadError', () => {
		if (!win.navigator.onLine) return
		const last = loadPreloadReloadTime()
		if (last !== null && Date.now() - last < RELOAD_AGAIN_AFTER_MS) return
		if (!savePreloadReloadTime(Date.now())) return
		win.location.reload()
	})
}

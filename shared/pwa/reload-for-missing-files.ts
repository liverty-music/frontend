import {
	loadPreloadReloadTime,
	savePreloadReloadTime,
} from '../adapter/storage/preload-reload-storage'

/** A second failure this soon after a reload means reloading does not help. */
const RELOAD_AGAIN_AFTER_MS = 60_000

type ReloadableWindow = {
	navigator: { onLine: boolean }
	location: { reload(): void }
}

const reloading = new WeakSet<ReloadableWindow>()

/**
 * Whether the page is being loaded again by {@link reloadForMissingFiles}. It
 * runs on until the server answers, so what fails meanwhile is neither shown
 * nor reported: the reload may repair it (OpenSpec `global/app-shell`,
 * "A reload repairs the start").
 */
export function isReloading(win: ReloadableWindow = window): boolean {
	return reloading.has(win)
}

/**
 * Reload the app because a file it needs now cannot be loaded.
 *
 * Every web server answers for the built files of every release, so this is the
 * last resort (OpenSpec keep-every-release-loadable, design D6): for a bad
 * connection, or a server that cannot reach the asset store.
 *
 * At most once a minute, and not while offline: a reload cannot help there, and
 * the failure reaches the screen's own error message instead.
 *
 * Returns whether this call reloads the page.
 */
export function reloadForMissingFiles(win: ReloadableWindow = window): boolean {
	if (!win.navigator.onLine) return false
	const last = loadPreloadReloadTime()
	if (last !== null && Date.now() - last < RELOAD_AGAIN_AFTER_MS) return false
	if (!savePreloadReloadTime(Date.now())) return false
	reloading.add(win)
	win.location.reload()
	return true
}

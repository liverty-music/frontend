/**
 * What became of shared files: handed to the share sheet, downloaded (no file
 * sharing in this browser), or the fan closed the share sheet.
 */
export type ShareFileOutcome = 'shared' | 'downloaded' | 'cancelled'

/** The browser features handing over files depends on. */
export interface ShareFileEnv {
	readonly navigator: Pick<Navigator, 'share' | 'canShare'>
	download(file: File): void
}

/**
 * Hand `data.files` to the share sheet in one share, with whatever else `data`
 * carries, where the browser can share files; download every file otherwise.
 * It calls `share()` before it awaits anything, so a caller that calls it from
 * a tap keeps the user activation `share()` needs.
 */
export async function shareFile(
	env: ShareFileEnv,
	data: ShareData & { files: File[] },
): Promise<ShareFileOutcome> {
	const nav = env.navigator
	if (typeof nav.canShare === 'function' && nav.canShare(data)) {
		try {
			await nav.share(data)
			return 'shared'
		} catch (err) {
			if (err instanceof DOMException && err.name === 'AbortError') {
				return 'cancelled'
			}
			throw err
		}
	}
	for (const file of data.files) env.download(file)
	return 'downloaded'
}

/** Save `file` to the device as a download. */
export function downloadFile(file: File): void {
	const url = URL.createObjectURL(file)
	const a = document.createElement('a')
	a.href = url
	a.download = file.name
	document.body.append(a)
	a.click()
	a.remove()
	// Revoke once the browser has started the download.
	setTimeout(() => URL.revokeObjectURL(url), 1000)
}

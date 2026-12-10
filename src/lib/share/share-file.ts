/**
 * What became of a shared file: handed to the share sheet, downloaded (no file
 * sharing in this browser), or the fan closed the share sheet.
 */
export type ShareFileOutcome = 'shared' | 'downloaded' | 'cancelled'

/** The browser features handing over a file depends on. */
export interface ShareFileEnv {
	readonly navigator: Pick<Navigator, 'share' | 'canShare'>
	download(file: File): void
}

/**
 * Hand `data.files` to the share sheet, with whatever else `data` carries,
 * where the browser can share files; download the first file otherwise.
 */
export async function shareFile(
	env: ShareFileEnv,
	data: ShareData & { files: [File] },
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
	env.download(data.files[0])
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

import { StorageKeys } from '../../constants/storage-keys'

/** The prompt cards: `sign_up` asks a guest to sign up, `install` offers the home screen. */
export type PromptCardKind = 'sign_up' | 'install'

const KINDS: readonly PromptCardKind[] = ['sign_up', 'install']

/**
 * The cards the fan closed and has not yet been asked again. An absent key, a
 * value that is not a list of known kinds, or a storage that cannot be read (a
 * private window) yields none, so a card is shown rather than lost.
 */
export function loadClosedPromptCards(): ReadonlySet<PromptCardKind> {
	try {
		const raw = localStorage.getItem(StorageKeys.promptCardsClosed)
		if (!raw) return new Set()
		const parsed: unknown = JSON.parse(raw)
		if (!Array.isArray(parsed)) return new Set()
		return new Set(KINDS.filter((kind) => parsed.includes(kind)))
	} catch {
		return new Set()
	}
}

/** Keep the closed cards for the next visit; an unwritable storage keeps nothing. */
export function saveClosedPromptCards(
	closed: ReadonlySet<PromptCardKind>,
): void {
	try {
		if (closed.size === 0) {
			localStorage.removeItem(StorageKeys.promptCardsClosed)
			return
		}
		localStorage.setItem(
			StorageKeys.promptCardsClosed,
			JSON.stringify([...closed]),
		)
	} catch {
		// Nothing to keep on this device.
	}
}

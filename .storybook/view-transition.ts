const DEADLINE_MS = 10_000

/** What a watched View Transition gave. */
export interface WatchedTransition<T> {
	/** What `atReady` returned. */
	read: T
	/** Settles when the transition has ended. */
	finished: Promise<void>
}

/**
 * Watches for the next View Transition the document starts, so call it before
 * the action that starts one. The browser captures the old view in its own
 * time, so the pseudo-elements and their animations do not exist a fixed
 * number of frames after the action. `atReady` runs as soon as they do, before
 * a frame can move them.
 */
export function watchViewTransition<T = void>(
	atReady: () => T = () => undefined as T,
): Promise<WatchedTransition<T>> {
	return new Promise((resolve, reject) => {
		const own = Object.getOwnPropertyDescriptor(document, 'startViewTransition')
		const original = document.startViewTransition
		const restore = () => {
			clearTimeout(timer)
			if (own) Object.defineProperty(document, 'startViewTransition', own)
			else delete (document as Partial<Document>).startViewTransition
		}
		const timer = setTimeout(() => {
			restore()
			reject(new Error(`no view transition started within ${DEADLINE_MS} ms`))
		}, DEADLINE_MS)
		document.startViewTransition = (update) => {
			restore()
			const transition = original.call(document, update)
			transition.ready
				.then(() =>
					resolve({
						read: atReady(),
						finished: transition.finished,
					}),
				)
				.catch(reject)
			return transition
		}
	})
}

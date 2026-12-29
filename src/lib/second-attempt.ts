/**
 * The wait before a failed call is sent the second and last time (specs
 * app-shell "A read the server could not take is sent again once" and "A call
 * that changes something is not resent unasked").
 */

const SHORTEST_WAIT_MS = 500
const LONGEST_WAIT_MS = 2000

/**
 * Waits between 0.5 and 2 seconds, a random time each call, so that devices
 * whose calls failed together do not send them again together. Rejects with the
 * reason of `signal` when it aborts first.
 */
export const waitBeforeSecondAttempt = (signal: AbortSignal): Promise<void> =>
	new Promise((resolve, reject) => {
		signal.throwIfAborted()
		const onAbort = (): void => {
			clearTimeout(timer)
			reject(signal.reason)
		}
		const timer = setTimeout(
			() => {
				signal.removeEventListener('abort', onAbort)
				resolve()
			},
			SHORTEST_WAIT_MS + Math.random() * (LONGEST_WAIT_MS - SHORTEST_WAIT_MS),
		)
		signal.addEventListener('abort', onAbort, { once: true })
	})

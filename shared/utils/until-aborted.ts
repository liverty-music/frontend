/**
 * `work`'s result, or a rejection with the signal's reason as soon as `signal`
 * aborts. The work itself goes on: others may be waiting for it.
 */
export function untilAborted<T>(
	work: Promise<T>,
	signal: AbortSignal,
): Promise<T> {
	return new Promise((resolve, reject) => {
		const abort = () => reject(signal.reason)
		if (signal.aborted) abort()
		signal.addEventListener('abort', abort, { once: true })
		work
			.then(resolve, reject)
			.finally(() => signal.removeEventListener('abort', abort))
	})
}

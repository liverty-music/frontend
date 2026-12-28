/** Runs a step again after a temporary failure, a bounded number of times. */

export type RetryOptions = {
	/** The wait before each further attempt; its length bounds them. */
	waitsMs?: readonly number[]
	/** Whether a later attempt could succeed. Every error, when left out. */
	isTransient?: (error: unknown) => boolean
}

const WAITS_MS: readonly number[] = [2_000, 4_000]

/** Resolves with `run`'s result, or rejects with the last attempt's error. */
export async function withRetry<T>(
	run: () => T | Promise<T>,
	{ waitsMs = WAITS_MS, isTransient = () => true }: RetryOptions = {},
): Promise<T> {
	for (let attempt = 0; ; attempt++) {
		try {
			return await run()
		} catch (error) {
			const wait = waitsMs[attempt]
			if (wait === undefined || !isTransient(error)) throw error
			console.warn(
				`attempt ${attempt + 1} of ${waitsMs.length + 1} failed: ${error}; retrying in ${wait} ms`,
			)
			await new Promise((done) => setTimeout(done, wait))
		}
	}
}

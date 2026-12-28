/** Downloads a text file, riding out a temporary failure of the server. */

import { type RetryOptions, withRetry } from './retry.lib'

class HttpError extends Error {
	constructor(readonly status: number) {
		super(`fetch failed: HTTP ${status}`)
	}
}

/**
 * The body of `url`. A 5xx response and a network error (the time limit of an
 * attempt included) are tried again; any other failed response, such as a 404,
 * would fail the same way again and is thrown at once.
 */
export function fetchText(
	url: string,
	{
		timeoutMs = 30_000,
		waitsMs,
	}: { timeoutMs?: number } & Pick<RetryOptions, 'waitsMs'> = {},
): Promise<string> {
	return withRetry(
		async () => {
			const response = await fetch(url, {
				signal: AbortSignal.timeout(timeoutMs),
			})
			if (!response.ok) throw new HttpError(response.status)
			// Read here: the connection can drop in the middle of the body.
			return response.text()
		},
		{
			waitsMs,
			isTransient: (error) =>
				!(error instanceof HttpError) || error.status >= 500,
		},
	)
}

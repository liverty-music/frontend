/**
 * A failure that stops an app from starting, with the category its error
 * screen shows (`diagnosis`). The message holds the details, shown only in a
 * development build.
 */
export class StartupError extends Error {
	public override readonly name = 'StartupError'

	constructor(
		message: string,
		public readonly diagnosis: string,
		options?: ErrorOptions,
	) {
		super(message, options)
	}
}

/**
 * The error for a `/config.json` request or body read that failed: a request
 * that got no answer in time is a timeout, whatever it was doing then.
 */
export function configReadError(
	err: unknown,
	stage: 'fetch' | 'parse',
): StartupError {
	const message = err instanceof Error ? err.message : String(err)
	const name = (err as { name?: unknown } | null)?.name
	if (name === 'TimeoutError' || name === 'AbortError') {
		return new StartupError(
			`config.json fetch timed out: ${message}`,
			'config.json: timeout',
			{ cause: err },
		)
	}
	return new StartupError(
		`config.json ${stage} failed: ${message}`,
		stage === 'fetch'
			? 'config.json: network error'
			: 'config.json: not a JSON document',
		{ cause: err },
	)
}

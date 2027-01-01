import { Code, ConnectError } from '@connectrpc/connect'

/**
 * The server refused the call because too many were made (ResourceExhausted).
 * The same call sent again at once is refused too, so the fan is asked to try
 * later.
 */
export const isTooManyRequests = (err: unknown): boolean =>
	err instanceof ConnectError && err.code === Code.ResourceExhausted

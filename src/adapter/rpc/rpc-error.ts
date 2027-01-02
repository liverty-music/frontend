import { Code } from '@connectrpc/connect'

/**
 * A failed call to the backend: the `ConnectError` a client rejects with, or
 * the failure to load the client itself.
 */
export interface RpcError extends Error {
	readonly code: Code
}

/**
 * The client of a service could not be loaded, so its call was never sent. Its
 * code is the one Connect gives a request that could not be sent either, or
 * DeadlineExceeded when the load took longer than a request may.
 */
export class RpcClientLoadError extends Error implements RpcError {
	public constructor(
		cause?: unknown,
		public readonly code: Code = Code.Unknown,
	) {
		super('the RPC client could not be loaded', { cause })
		this.name = 'RpcClientLoadError'
	}
}

/**
 * Whether a call to the backend failed with `err`. Outside the RPC clients this
 * replaces `instanceof ConnectError`: importing that class brings in the
 * protobuf runtime, which the first screen does without. Connect recognizes its
 * own errors by name too, for copies of the package that differ.
 */
export const isRpcError = (err: unknown): err is RpcError =>
	err instanceof RpcClientLoadError ||
	(err instanceof Error &&
		err.name === 'ConnectError' &&
		'code' in err &&
		typeof err.code === 'number')

/** The code a call failed with; undefined when `err` is no failed call. */
export const rpcErrorCode = (err: unknown): Code | undefined =>
	isRpcError(err) ? err.code : undefined

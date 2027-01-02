import { Code } from '@connectrpc/connect'
import { type Constructable, DI } from 'aurelia'

import { untilAborted } from '../../../shared/utils/until-aborted'
import { IAppConfig } from '../../config/app-config'
import { RpcClientLoadError } from './rpc-error'

/** Every public member is an asynchronous method, so a call can wait. */
type AsyncMethods<T> = {
	readonly [K in keyof T]: (...args: never[]) => Promise<unknown>
}

type Method = (...args: unknown[]) => Promise<unknown>

/**
 * `load`'s client, or a rejection once a request's timeout has passed or the
 * call's own signal aborts: the transport watches both only from the moment the
 * client exists. The load itself goes on, for the next call.
 */
async function inTime<T>(
	load: Promise<T>,
	timeoutMs: number,
	signal: AbortSignal | undefined,
): Promise<T> {
	const deadline = new AbortController()
	const timer = setTimeout(
		() =>
			deadline.abort(new RpcClientLoadError(undefined, Code.DeadlineExceeded)),
		timeoutMs,
	)
	try {
		return await untilAborted(
			load,
			signal ? AbortSignal.any([deadline.signal, signal]) : deadline.signal,
		)
	} finally {
		clearTimeout(timer)
	}
}

/**
 * The DI token of an RPC client whose module is loaded at its first call. The
 * token resolves to a stand-in with the client's methods; the first one called
 * loads the module, constructs the client and passes the call on. A load that
 * fails rejects the calls that waited for it, and the next call tries again. A
 * call waits for the load no longer than for an answer.
 */
export function lazyRpcClient<T extends AsyncMethods<T>>(
	name: string,
	load: () => Promise<Constructable<T & object>>,
) {
	return DI.createInterface<T>(name, (x) =>
		x.cachedCallback((container) => {
			let client: Promise<T> | null = null
			const loaded = (): Promise<T> => {
				client ??= load().then(
					(type) => container.invoke(type),
					(err: unknown) => {
						client = null
						throw new RpcClientLoadError(err)
					},
				)
				return client
			}
			const methods = new Map<string, Method>()
			return new Proxy({} as T & object, {
				get(_, member) {
					// What asks for a symbol or `then` is checking what this is.
					if (typeof member === 'symbol' || member === 'then') return undefined
					let method = methods.get(member)
					if (!method) {
						method = async (...args) => {
							const target = (await inTime(
								loaded(),
								container.get(IAppConfig).rpcTimeoutMs,
								args.find((arg) => arg instanceof AbortSignal),
							)) as Record<string, Method>
							return target[member](...args)
						}
						methods.set(member, method)
					}
					return method
				},
			})
		}),
	)
}

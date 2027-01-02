import { type Constructable, DI } from 'aurelia'

import { RpcClientLoadError } from './rpc-error'

/** Every public member is an asynchronous method, so a call can wait. */
type AsyncMethods<T> = {
	readonly [K in keyof T]: (...args: never[]) => Promise<unknown>
}

type Method = (...args: unknown[]) => Promise<unknown>

/**
 * The DI token of an RPC client whose module is loaded at its first call. The
 * token resolves to a stand-in with the client's methods; the first one called
 * loads the module, constructs the client and passes the call on. A load that
 * fails rejects the calls that waited for it, and the next call tries again.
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
							const target = (await loaded()) as Record<string, Method>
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

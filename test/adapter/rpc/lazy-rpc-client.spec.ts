import { DI, ILogger, resolve } from 'aurelia'
import { describe, expect, it, vi } from 'vitest'

import { lazyRpcClient } from '../../../src/adapter/rpc/lazy-rpc-client'
import { RpcClientLoadError } from '../../../src/adapter/rpc/rpc-error'
import { failureCause } from '../../../src/failure/failure-cause'
import { createTestContainer } from '../../helpers/create-container'

const SPEC = 'components/infrastructure/fan/web/global/page-delivery'

const constructed = vi.fn()

class GreetingClient {
	// Resolved while the client is constructed, as the real ones do.
	public constructor() {
		constructed(resolve(ILogger))
	}

	public async greet(name: string, signal?: AbortSignal): Promise<string> {
		signal?.throwIfAborted()
		return `Hello ${name}`
	}

	public async fail(): Promise<void> {
		throw new Error('refused')
	}
}

function client(load: () => Promise<typeof GreetingClient>) {
	constructed.mockClear()
	const token = lazyRpcClient<GreetingClient>('IGreetingClient', load)
	return createTestContainer().get(token)
}

describe('lazyRpcClient', () => {
	it('loads the client at its first call, once for every call', async () => {
		const load = vi.fn(async () => GreetingClient)
		const sut = client(load)
		expect(load).not.toHaveBeenCalled()

		await expect(
			Promise.all([sut.greet('Aimer'), sut.greet('LiSA')]),
		).resolves.toEqual(['Hello Aimer', 'Hello LiSA'])
		await sut.greet('Ado')

		expect(load).toHaveBeenCalledTimes(1)
		expect(constructed).toHaveBeenCalledExactlyOnceWith(expect.anything())
	})

	it('rejects with what the client rejects with', async () => {
		const sut = client(async () => GreetingClient)

		await expect(sut.fail()).rejects.toThrow('refused')
		await expect(
			sut.greet('Aimer', AbortSignal.abort(new Error('left'))),
		).rejects.toThrow('left')
	})

	it(`@spec ${SPEC} "A client cannot be loaded"`, async () => {
		const load = vi
			.fn(async () => GreetingClient)
			.mockRejectedValueOnce(
				new TypeError('Failed to fetch dynamically imported module: /a.js'),
			)
		const sut = client(load)

		const err = await sut.greet('Aimer').catch((e: unknown) => e)
		expect(err).toBeInstanceOf(RpcClientLoadError)
		expect(failureCause(err, true)).toBe('noAnswer')

		await expect(sut.greet('Aimer')).resolves.toBe('Hello Aimer')
	})

	it('can be awaited and inspected without loading the client', async () => {
		const load = vi.fn(async () => GreetingClient)
		const sut = client(load)

		expect(await sut).toBe(sut)
		expect(String(Object.prototype.toString.call(sut))).toBe('[object Object]')
		expect(load).not.toHaveBeenCalled()
	})

	it('is one client for the whole app', () => {
		const token = lazyRpcClient<GreetingClient>(
			'IGreetingClient',
			async () => GreetingClient,
		)
		const root = DI.createContainer()

		expect(root.createChild().get(token)).toBe(root.get(token))
	})
})

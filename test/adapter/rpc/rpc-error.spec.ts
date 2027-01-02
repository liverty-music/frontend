import { Code, ConnectError } from '@connectrpc/connect'
import { describe, expect, it } from 'vitest'

import {
	isRpcError,
	RpcClientLoadError,
	rpcErrorCode,
} from '../../../src/adapter/rpc/rpc-error'

describe('rpcErrorCode', () => {
	it('reads the code of an error of Connect', () => {
		const err = new ConnectError('gone', Code.NotFound)

		expect(isRpcError(err)).toBe(true)
		expect(rpcErrorCode(err)).toBe(Code.NotFound)
	})

	it('gives a client that could not be loaded the code of a request that could not be sent', () => {
		const unsent = ConnectError.from(new TypeError('Failed to fetch'))

		expect(rpcErrorCode(new RpcClientLoadError(new TypeError('x')))).toBe(
			unsent.code,
		)
	})

	it.each([
		['a bug', new TypeError('x is undefined')],
		['an aborted read', new DOMException('left', 'AbortError')],
		['a value that is no error', { name: 'ConnectError', code: 5 }],
		['nothing', undefined],
	])('is undefined for %s', (_, err) => {
		expect(isRpcError(err)).toBe(false)
		expect(rpcErrorCode(err)).toBeUndefined()
	})
})

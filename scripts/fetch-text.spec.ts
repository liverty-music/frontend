import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'

import { describe, expect, it } from 'vitest'

import { fetchText } from './fetch-text.lib'

/** A server that leaves its first `silent` requests unanswered. */
async function slowServer(silent: number) {
	let requests = 0
	const server = createServer((_, response) => {
		if (++requests > silent) response.end('catalogue')
	})
	await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
	const { port } = server.address() as AddressInfo
	return {
		url: `http://127.0.0.1:${port}/`,
		requests: () => requests,
		close: () => {
			server.closeAllConnections()
			server.close()
		},
	}
}

const options = { timeoutMs: 200, waitsMs: [1, 1] }

describe('fetchText', () => {
	it('tries again after an attempt runs out of time', async () => {
		const server = await slowServer(1)

		await expect(fetchText(server.url, options)).resolves.toBe('catalogue')
		expect(server.requests()).toBe(2)
		server.close()
	})

	it('gives up after the last attempt', async () => {
		const server = await slowServer(Infinity)

		await expect(fetchText(server.url, options)).rejects.toThrow(/time/i)
		expect(server.requests()).toBe(3)
		server.close()
	})
})

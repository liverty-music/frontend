/**
 * Runs the script against a local server that fails the way the real one can.
 */
import { spawn } from 'node:child_process'
import { createServer, type RequestListener } from 'node:http'
import type { AddressInfo } from 'node:net'

import { describe, expect, it } from 'vitest'

import { Events } from '../src/services/analytics-events'

const CATALOG = [
	'## Event catalogue',
	...Object.values(Events).map((name) => `| \`${name}\` |`),
	'### Removed events',
].join('\n')

/** An answer of the server to one request. */
const answer =
	(status: number): RequestListener =>
	(_, response) => {
		response.writeHead(status)
		response.end(status === 200 ? CATALOG : '')
	}
const drop: RequestListener = (request) => request.socket.destroy()

/**
 * Runs the script against a server that gives `answers` in turn, then repeats
 * the last one.
 */
async function check(...answers: RequestListener[]) {
	let requests = 0
	const server = createServer((request, response) => {
		answers[Math.min(requests++, answers.length - 1)](request, response)
	})
	await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
	const { port } = server.address() as AddressInfo
	const script = spawn('bun', ['scripts/check-event-catalog.ts'], {
		env: {
			...process.env,
			EVENT_CATALOG: `http://127.0.0.1:${port}/catalog.md`,
		},
	})
	let output = ''
	script.stdout.on('data', (chunk) => (output += chunk))
	script.stderr.on('data', (chunk) => (output += chunk))
	const status = await new Promise((done) => script.on('close', done))
	server.close()
	return { status, output, requests }
}

describe('check-event-catalog download', () => {
	it('passes after a 503', async () => {
		const result = await check(answer(503), answer(200))

		expect(result).toMatchObject({ status: 0, requests: 2 })
	}, 30_000)

	it('passes after a dropped connection', async () => {
		const result = await check(drop, answer(200))

		expect(result).toMatchObject({ status: 0, requests: 2 })
	}, 30_000)

	it('does not retry a 404', async () => {
		const result = await check(answer(404))

		expect(result).toMatchObject({ status: 1, requests: 1 })
		expect(result.output).toContain('HTTP 404')
	}, 30_000)

	it('fails with the last error after the third attempt', async () => {
		const result = await check(answer(500), answer(502), answer(503))

		expect(result).toMatchObject({ status: 1, requests: 3 })
		expect(result.output).toContain('FAILED')
		expect(result.output).toContain('Error: fetch failed: HTTP 503')
	}, 30_000)
})

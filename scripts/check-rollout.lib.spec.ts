import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'

import { afterEach, describe, expect, it } from 'vitest'

import { namedFiles, watchRollout } from './check-rollout.lib'

const page = (release: string) =>
	`<head><link rel="preconnect" href="https://api.example">` +
	`<link rel="icon" href="/favicon.ico">` +
	`<script src="/assets/start-guard-1.js"></script>` +
	`<script type="module" crossorigin src="/assets/index-${release}.js"></script></head>`

let server: Server | undefined

afterEach(() => {
	server?.close()
})

/**
 * Answers the page of one of `releases` in turn, and has the files of `has`
 * only, as servers without the other release's files do.
 */
async function serve(releases: string[], has: string[]): Promise<string> {
	let pages = 0
	server = createServer((req, res) => {
		const path = new URL(req.url ?? '/', 'http://app').pathname
		if (path === '/') {
			res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
			res.end(page(releases[pages++ % releases.length]))
			return
		}
		const missing =
			path.startsWith('/assets/index-') &&
			!has.some((release) => path.includes(release))
		if (missing) {
			res.writeHead(404).end()
			return
		}
		res.writeHead(200, {
			'Content-Type': path.endsWith('.js') ? 'text/javascript' : 'image/x-icon',
		})
		res.end('x')
	})
	await new Promise<void>((done) => server?.listen(0, '127.0.0.1', done))
	return `http://127.0.0.1:${(server.address() as AddressInfo).port}`
}

const options = { settled: 3, pauseMs: 1, timeoutMs: 2000 }

describe('namedFiles', () => {
	it("lists the files of the page's own origin", () => {
		expect(namedFiles(page('new'))).toEqual([
			'/favicon.ico',
			'/assets/start-guard-1.js',
			'/assets/index-new.js',
		])
	})
})

describe('watchRollout', () => {
	it('passes when every file loads and the new release is served', async () => {
		const url = await serve(['new'], ['new'])

		const report = await watchRollout(
			[{ url, entry: 'assets/index-new.js' }],
			options,
		)

		expect(report).toEqual({
			rolledOut: true,
			pages: 3,
			files: 9,
			failures: new Map(),
		})
	})

	it('records each file a page of the rollout could not load', async () => {
		// The page comes from either release; only the new one's files are here.
		const url = await serve(['old', 'new', 'new', 'new', 'new'], ['new'])

		const report = await watchRollout(
			[{ url, entry: 'assets/index-new.js' }],
			options,
		)

		expect(report.rolledOut).toBe(true)
		expect([...report.failures]).toEqual([
			[`${url}/assets/index-old.js answered 404`, 1],
		])
	})

	it('is not rolled out while the old release is served', async () => {
		const url = await serve(['old'], ['old'])

		const report = await watchRollout([{ url, entry: 'assets/index-new.js' }], {
			...options,
			timeoutMs: 100,
		})

		expect(report.rolledOut).toBe(false)
	})

	it('records a script served as a page', async () => {
		server = createServer((_req, res) => {
			res.writeHead(200, { 'Content-Type': 'text/html' })
			res.end(page('new'))
		})
		await new Promise<void>((done) => server?.listen(0, '127.0.0.1', done))
		const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`

		const report = await watchRollout([{ url, entry: 'assets/index-new.js' }], {
			...options,
			settled: 1,
		})

		expect([...report.failures.keys()]).toEqual(
			expect.arrayContaining([
				`${url}/assets/index-new.js served as text/html`,
			]),
		)
	})
})

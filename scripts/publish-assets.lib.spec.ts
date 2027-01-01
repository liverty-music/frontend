import { execFileSync } from 'node:child_process'
import {
	chmodSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	rmSync,
	writeFileSync,
} from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import {
	CACHE_CONTROL,
	extractAssets,
	publishAssets,
	type Store,
} from './publish-assets.lib'

const SPEC = 'components/infrastructure/fan/web/global/page-delivery'

type Stored = { type: string; cache: string; content: Buffer }

/**
 * The Cloud Storage upload API and the public address in one: an upload with
 * `ifGenerationMatch=0` creates an object or answers 412.
 */
const objects = new Map<string, Stored>()
/** Names the public address does not serve. */
const unavailable = new Set<string>()
let server: Server
let store: Store
const dirs: string[] = []

beforeEach(async () => {
	objects.clear()
	unavailable.clear()
	server = createServer((req, res) => {
		const url = new URL(req.url ?? '/', 'http://store')
		if (req.method === 'POST') {
			const chunks: Buffer[] = []
			req.on('data', (chunk) => chunks.push(chunk))
			req.on('end', () => {
				const body = Buffer.concat(chunks)
				const boundary = req.headers['content-type']?.split('boundary=')[1]
				const start = (from: number) => body.indexOf('\r\n\r\n', from) + 4
				const metadataStart = start(0)
				const metadataEnd = body.indexOf(`\r\n--${boundary}`, metadataStart)
				const metadata = JSON.parse(
					body.subarray(metadataStart, metadataEnd).toString(),
				) as { name: string; contentType: string; cacheControl: string }
				if (
					req.headers.authorization !== 'Bearer token' ||
					url.searchParams.get('ifGenerationMatch') !== '0'
				) {
					res.writeHead(403).end()
					return
				}
				if (objects.has(metadata.name)) {
					res.writeHead(412).end()
					return
				}
				const contentStart = start(metadataEnd)
				objects.set(metadata.name, {
					type: metadata.contentType,
					cache: metadata.cacheControl,
					content: body.subarray(
						contentStart,
						body.lastIndexOf(`\r\n--${boundary}--`),
					),
				})
				res.writeHead(200).end('{}')
			})
			return
		}
		const name = url.pathname.slice(1)
		const object = objects.get(name)
		if (!object || unavailable.has(name)) {
			res.writeHead(404).end()
			return
		}
		res.writeHead(200, {
			'Content-Type': object.type,
			'Cache-Control': object.cache,
		})
		res.end(object.content)
	})
	await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
	const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
	store = { api: origin, bucket: 'store', token: 'token', origin }
})

afterEach(() => {
	server.close()
	for (const dir of dirs.splice(0))
		rmSync(dir, { recursive: true, force: true })
})

function directory(files: Record<string, string>): string {
	const dir = mkdtempSync(join(tmpdir(), 'publish-assets-'))
	dirs.push(dir)
	for (const [name, content] of Object.entries(files)) {
		mkdirSync(dirname(join(dir, name)), { recursive: true })
		writeFileSync(join(dir, name), content)
	}
	return dir
}

const BUILD = {
	'main-abc.js': 'export const main = 1\n',
	'main-abc.js.br': 'compressed',
	'admin/admin-def.css': 'body {}\n',
}

describe('publishAssets', () => {
	it(`uploads and loads back every built file @spec ${SPEC} "All files are available"`, async () => {
		const result = await publishAssets(directory(BUILD), store)

		expect(result).toEqual({ created: 2, present: 0 })
		const stored = [...objects]
			.sort(([a], [b]) => a.localeCompare(b))
			.map(([name, o]) => [name, o.type, o.cache, `${o.content}`])
		expect(stored).toEqual([
			[
				'assets/admin/admin-def.css',
				'text/css; charset=utf-8',
				CACHE_CONTROL,
				'body {}\n',
			],
			[
				'assets/main-abc.js',
				'text/javascript; charset=utf-8',
				CACHE_CONTROL,
				'export const main = 1\n',
			],
		])
		// The next release, or the same one again, holds the same files.
		expect(await publishAssets(directory(BUILD), store)).toEqual({
			created: 0,
			present: 2,
		})
	})

	it(`fails on a file that cannot be loaded @spec ${SPEC} "A file is not available"`, async () => {
		unavailable.add('assets/main-abc.js')

		await expect(publishAssets(directory(BUILD), store)).rejects.toThrow(
			/assets\/main-abc\.js answered 404/,
		)
	})

	it(`fails on a file served as another type @spec ${SPEC} "A file is not available"`, async () => {
		objects.set('assets/main-abc.js', {
			type: 'text/html',
			cache: CACHE_CONTROL,
			content: Buffer.from(BUILD['main-abc.js']),
		})

		await expect(publishAssets(directory(BUILD), store)).rejects.toThrow(
			/assets\/main-abc\.js served as text\/html/,
		)
	})

	it(`fails on a name that holds other content @spec ${SPEC} "A name already holds other content"`, async () => {
		await publishAssets(directory(BUILD), store)

		await expect(
			publishAssets(
				directory({ 'main-abc.js': 'export const main = 2\n' }),
				store,
			),
		).rejects.toThrow(/assets\/main-abc\.js holds other content/)
		expect(`${objects.get('assets/main-abc.js')?.content}`).toBe(
			'export const main = 1\n',
		)
	})

	// More files than the requests in flight at once: none may be skipped, and a
	// fault must name the file it belongs to.
	it('publishes a build of a hundred files and names the one at fault', async () => {
		const build = Object.fromEntries(
			Array.from({ length: 100 }, (_, i) => [`chunk-${i}.js`, `${i}`]),
		)
		unavailable.add('assets/chunk-77.js')

		await expect(publishAssets(directory(build), store)).rejects.toThrow(
			/cannot serve:\n\S+assets\/chunk-77\.js answered 404$/,
		)
		expect(objects.size).toBe(100)

		unavailable.clear()
		expect(await publishAssets(directory(build), store)).toEqual({
			created: 0,
			present: 100,
		})
	})

	it('fails on a file of a type the build does not write', async () => {
		await expect(
			publishAssets(directory({ 'a.bin': 'x' }), store),
		).rejects.toThrow(/no content type/)
	})

	it('fails on an image without built files', async () => {
		await expect(publishAssets(directory({}), store)).rejects.toThrow(
			/no built files/,
		)
	})
})

describe('extractAssets', () => {
	const path = process.env.PATH
	afterEach(() => {
		process.env.PATH = path
	})

	it('takes /srv/assets out of the image', async () => {
		const image = directory({
			'srv/assets/main-abc.js': 'x',
			'srv/index.html': 'page',
		})
		const tarball = join(directory({}), 'image.tar')
		execFileSync('tar', ['-c', '-f', tarball, '-C', image, 'srv'])
		// A `crane` that exports that tarball.
		const bin = directory({ crane: `#!/bin/sh\ncat ${tarball}\n` })
		chmodSync(join(bin, 'crane'), 0o755)
		process.env.PATH = `${bin}:${path}`
		const out = directory({})

		await extractAssets('registry/image@sha256:abc', out)

		expect(readdirSync(join(out, 'srv'))).toEqual(['assets'])
		expect(readdirSync(join(out, 'srv/assets'))).toEqual(['main-abc.js'])
	})
})

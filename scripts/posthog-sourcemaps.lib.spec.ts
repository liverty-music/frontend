import {
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import {
	filesWithReleaseId,
	type Hog,
	injectChunkIds,
	withReleaseId,
} from './posthog-sourcemaps.lib'

const SPEC = 'components/infrastructure/fan/web/global/page-delivery'

/** Answers as PostHog does when `hog` creates a release: one ID per version. */
function startPostHog(): Promise<Server> {
	const server = createServer((req, res) => {
		let body = ''
		req.on('data', (chunk) => {
			body += chunk
		})
		req.on('end', () => {
			if (req.method === 'GET') {
				res.writeHead(404, { 'content-type': 'application/json' })
				res.end('{}')
				return
			}
			const { version } = JSON.parse(body) as { version: string }
			res.writeHead(201, { 'content-type': 'application/json' })
			res.end(
				JSON.stringify({
					id: `01a2${version}-0000-0000-0000-000000000000`,
					hash_id: version,
					version,
					project: 'liverty-music-frontend',
				}),
			)
		})
	})
	return new Promise((done) =>
		server.listen(0, '127.0.0.1', () => done(server)),
	)
}

const DEBUG_ID = 'E8A8FB08400F465364756E2164756E21'
const dirs: string[] = []

/** One built file and its source map, as `Bun.build` writes them. */
function built(): string {
	const dir = mkdtempSync(join(tmpdir(), 'chunk-ids-'))
	dirs.push(dir)
	writeFileSync(
		join(dir, 'main.js'),
		`console.log(1)\n//# debugId=${DEBUG_ID}\n//# sourceMappingURL=main.js.map\n`,
	)
	writeFileSync(
		join(dir, 'main.js.map'),
		JSON.stringify({
			version: 3,
			sources: ['main.ts'],
			names: [],
			mappings: 'AAAA',
			debugId: DEBUG_ID,
		}),
	)
	return dir
}

const contents = (dir: string): Map<string, string> =>
	new Map(
		readdirSync(dir)
			.filter((name) => name.endsWith('.js'))
			.map((name) => [name, readFileSync(join(dir, name), 'utf8')]),
	)

let server: Server
let hog: Hog

beforeAll(async () => {
	server = await startPostHog()
	hog = {
		bin: resolve('node_modules/.bin/hog'),
		env: {
			PATH: process.env.PATH,
			HOG_HOST: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
			HOG_PERSONAL_API_KEY: 'phx_stand_in',
			HOG_PROJECT_ID: '1',
			DO_NOT_TRACK: '1',
		},
	}
})

afterAll(() => {
	server?.close()
	for (const dir of dirs) rmSync(dir, { recursive: true, force: true })
})

describe('injectChunkIds', () => {
	it(`builds the same files for two commits @spec ${SPEC} "A name already holds other content"`, async () => {
		const first = built()
		const second = built()

		const firstId = await injectChunkIds(hog, first, 'aaaa')
		const secondId = await injectChunkIds(hog, second, 'bbbb')

		expect(contents(first).get('main.js')).toContain('_posthogChunkIds')
		expect(contents(second)).toEqual(contents(first))
		expect(filesWithReleaseId(contents(first))).toEqual([])
		expect([firstId, secondId]).toEqual([
			'01a2aaaa-0000-0000-0000-000000000000',
			'01a2bbbb-0000-0000-0000-000000000000',
		])
	}, 60_000)

	it('asks for no release without a commit', async () => {
		expect(await injectChunkIds(hog, built(), undefined)).toBeUndefined()
	}, 60_000)
})

describe('filesWithReleaseId', () => {
	it('names the file that registers a release', () => {
		const files = new Map([
			['a.js', 'e._posthogReleaseId=e._posthogReleaseId||"01a2aaaa";export{}'],
			['b.js', 'const id = window._posthogReleaseId;'],
		])

		expect(filesWithReleaseId(files)).toEqual(['a.js'])
	})
})

describe('withReleaseId', () => {
	it('names the release in the head of the page', () => {
		expect(withReleaseId('<head>\n</head>', 'r-1')).toBe(
			'<head>\n  <meta name="posthog-release-id" content="r-1">\n</head>',
		)
	})
})

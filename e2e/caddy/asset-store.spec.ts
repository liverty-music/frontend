/**
 * A built file of another release, behind each app's Caddyfile on the Caddy
 * image its Dockerfile ships. Pods of two releases answer side by side during a
 * rollout and each holds only its own release's files under `/assets/`, so a
 * web server asks the asset store for a file it lacks. The store here is a
 * stand-in, never production's.
 *
 * Needs Docker, a build in `dist/` and Chromium:
 *   bun run build && bun run test:caddy
 */
import { execFileSync } from 'node:child_process'
import {
	chmodSync,
	cpSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from 'node:fs'
import { createServer, type IncomingMessage, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { extname, join, resolve } from 'node:path'

import { expect, type Page, test } from '@playwright/test'

import { pullImage } from '../../scripts/pull-image.lib'
import { caddyImageOf } from './caddy-image'

const SPEC = 'components/infrastructure/fan/web/global/page-delivery'
const IMMUTABLE = 'public, max-age=31536000, immutable'

const TYPES: Record<string, string> = {
	'.css': 'text/css; charset=utf-8',
	'.js': 'text/javascript; charset=utf-8',
	'.webp': 'image/webp',
	'.jpg': 'image/jpeg',
	'.woff': 'font/woff',
	'.woff2': 'font/woff2',
}

/** A file only the asset store has: another release built it. */
const OTHER_FILE = 'other-release-1a2b3c4d.js'
const OTHER_SOURCE = 'export const release = "another"\n'
/** A file the asset store fails to answer for. */
const BROKEN_FILE = 'broken-9c0d1e2f.js'
/** A file the server's own release built. */
const OWN_FILE = 'own-release-5e6f7a8b.js'
const OWN_SOURCE = 'export const release = "own"\n'

type Store = {
	url: string
	/** The names asked for, in order. */
	asked: string[]
	/** The names answered with a file. */
	served: string[]
	close: () => void
}

/** The asset store: the files of `directory`, as a bucket behind a CDN answers. */
async function startStore(directory: string): Promise<Store> {
	const asked: string[] = []
	const served: string[] = []
	const server: Server = createServer((req: IncomingMessage, res) => {
		const path = new URL(req.url ?? '/', 'http://store').pathname
		asked.push(path)
		if (path === `/assets/${BROKEN_FILE}`) {
			// The connection breaks before an answer.
			req.socket.destroy()
			return
		}
		const file = join(directory, path.replace(/^\/assets\//, ''))
		if (!path.startsWith('/assets/') || !existsSync(file)) {
			// A bucket's own 404 allows caching; no web server may pass that on.
			res.writeHead(404, { 'Cache-Control': 'public, max-age=3600' })
			res.end('NoSuchKey')
			return
		}
		const etag = `"${readFileSync(file).length}"`
		const headers = {
			'Content-Type': TYPES[extname(file)],
			'Cache-Control': IMMUTABLE,
			ETag: etag,
		}
		if (req.headers['if-none-match'] === etag) {
			res.writeHead(304, headers)
			res.end()
			return
		}
		served.push(path)
		res.writeHead(200, headers)
		res.end(readFileSync(file))
	})
	await new Promise<void>((done) => server.listen(0, '0.0.0.0', done))
	const { port } = server.address() as AddressInfo
	return {
		url: `http://host.docker.internal:${port}`,
		asked,
		served,
		close: () => server.close(),
	}
}

type Web = { base: string; stop: () => void }

/** The app's web server: its Caddyfile over `srv`, asking `store`. */
async function startWeb(
	dockerfile: string,
	caddyfile: string,
	srv: string,
	store: Store,
): Promise<Web> {
	const image = caddyImageOf(dockerfile)
	await pullImage(image)
	const id = execFileSync('docker', [
		'run',
		'--detach',
		'--rm',
		'--publish=127.0.0.1::80',
		'--add-host=host.docker.internal:host-gateway',
		`--env=ASSET_STORE=${store.url}`,
		`--volume=${srv}:/srv:ro`,
		`--volume=${resolve(caddyfile)}:/etc/caddy/Caddyfile:ro`,
		image,
	])
		.toString()
		.trim()
	const published = execFileSync('docker', ['port', id, '80/tcp'])
		.toString()
		.split('\n')[0]
	const base = `http://${published}`
	await expect
		.poll(
			() =>
				fetch(`${base}/config.json`).then(
					(r) => r.status,
					() => 0,
				),
			{ message: `${caddyfile} to answer`, timeout: 20_000 },
		)
		.toBe(200)
	return { base, stop: () => execFileSync('docker', ['rm', '--force', id]) }
}

/** A temporary directory the Caddy user can read. */
function temporary(name: string): string {
	const directory = mkdtempSync(join(tmpdir(), `${name}-`))
	chmodSync(directory, 0o755)
	return directory
}

test.beforeAll(() => {
	// The first pull on a machine downloads the image.
	test.setTimeout(5 * 60 * 1000)
})

const apps = [
	{ app: 'fan', dockerfile: 'Dockerfile', caddyfile: 'Caddyfile' },
	{
		app: 'admin',
		dockerfile: 'Dockerfile.admin',
		caddyfile: 'Caddyfile.admin',
	},
	{
		app: 'organizer',
		dockerfile: 'Dockerfile.organizer',
		caddyfile: 'Caddyfile.organizer',
	},
	{
		app: 'reception',
		dockerfile: 'Dockerfile.reception',
		caddyfile: 'Caddyfile.reception',
	},
]

for (const { app, dockerfile, caddyfile } of apps) {
	test.describe(`the ${app} app's web server`, () => {
		let srv = ''
		let files = ''
		let store: Store
		let web: Web

		test.beforeAll(async () => {
			test.setTimeout(5 * 60 * 1000)
			srv = temporary('srv')
			mkdirSync(join(srv, 'assets'))
			writeFileSync(join(srv, 'config.json'), '{}')
			writeFileSync(join(srv, 'assets', OWN_FILE), OWN_SOURCE)
			files = temporary('store')
			writeFileSync(join(files, OTHER_FILE), OTHER_SOURCE)
			store = await startStore(files)
			web = await startWeb(dockerfile, caddyfile, srv, store)
		})

		test.afterAll(() => {
			web?.stop()
			store?.close()
			rmSync(srv, { recursive: true, force: true })
			rmSync(files, { recursive: true, force: true })
		})

		test(`answers with a built file only another release has @spec ${SPEC} "Built file of another release"`, async () => {
			const url = `${web.base}/assets/${OTHER_FILE}`

			const response = await fetch(url)

			expect(response.status).toBe(200)
			expect(response.headers.get('content-type')).toContain('javascript')
			expect(response.headers.get('cache-control')).toBe(IMMUTABLE)
			expect(await response.text()).toBe(OTHER_SOURCE)

			// A browser or an edge cache that checks its copy again.
			const again = await fetch(url, {
				headers: { 'If-None-Match': response.headers.get('etag') ?? '' },
			})
			expect(again.status).toBe(304)
		})

		test('answers with its own built file by itself, cacheable for a year', async () => {
			const response = await fetch(`${web.base}/assets/${OWN_FILE}`)

			expect(response.status).toBe(200)
			expect(response.headers.get('cache-control')).toBe(IMMUTABLE)
			expect(await response.text()).toBe(OWN_SOURCE)
			expect(store.asked).not.toContain(`/assets/${OWN_FILE}`)
		})

		test(`answers 404 that nothing caches for a file no release built @spec ${SPEC} "File that no release built"`, async () => {
			const response = await fetch(`${web.base}/assets/gone-0000.js`)

			expect(response.status).toBe(404)
			expect(response.headers.get('cache-control')).toBe('no-store')
			expect(await response.text()).toBe('')
		})

		test('answers 404 that nothing caches when the asset store fails', async () => {
			const response = await fetch(`${web.base}/assets/${BROKEN_FILE}`)

			expect(response.status).toBe(404)
			expect(response.headers.get('cache-control')).toBe('no-store')
			expect(store.asked).toContain(`/assets/${BROKEN_FILE}`)
		})
	})
}

test.describe("the fan app in a browser, its files another release's", () => {
	let srv = ''
	let files = ''
	let store: Store
	let web: Web

	test.beforeEach(async () => {
		test.setTimeout(5 * 60 * 1000)
		// The store holds what this release built.
		files = temporary('store')
		cpSync(resolve('dist/assets'), files, { recursive: true })
		srv = temporary('srv')
		cpSync(resolve('dist'), srv, { recursive: true })
		store = await startStore(files)
		web = await startWeb('Dockerfile', 'Caddyfile', srv, store)
	})

	test.afterEach(() => {
		web?.stop()
		store?.close()
		rmSync(srv, { recursive: true, force: true })
		rmSync(files, { recursive: true, force: true })
	})

	/** Leaves the server none of the files the page's release built. */
	function replaceRelease(): void {
		for (const name of readdirSync(join(srv, 'assets')))
			rmSync(join(srv, 'assets', name), { recursive: true })
	}

	/** Nothing leaves this machine; counts the page documents. */
	async function watch(page: Page): Promise<() => number> {
		let documents = 0
		page.on('request', (request) => {
			if (request.isNavigationRequest() && request.frame() === page.mainFrame())
				documents++
		})
		await page.route(
			(url) => url.origin !== new URL(web.base).origin,
			(route) => route.abort(),
		)
		return () => documents
	}

	test.use({ serviceWorkers: 'block' })

	test(`shows the opened screen without a reload @spec ${SPEC} "App opened while a release rolls out"`, async ({
		page,
	}) => {
		replaceRelease()
		const documents = await watch(page)

		await page.goto(`${web.base}/discovery`)

		await expect(page.locator('discovery-route')).toBeVisible()
		await expect(page.locator('.startup-error')).toHaveCount(0)
		expect(documents()).toBe(1)
		expect(store.served.length).toBeGreaterThan(0)
	})

	test(`opens another screen in the running page without a reload @spec ${SPEC} "Page opened before a release"`, async ({
		page,
	}) => {
		const documents = await watch(page)
		// The app fetches the other screens' files ahead: hold the one of the
		// screen opened below until the release has replaced this one.
		let release: () => void = () => {}
		const released = new Promise<void>((done) => {
			release = done
		})
		await page.route('**/assets/consent-route-*.js', async (route) => {
			await released
			await route.continue()
		})
		await page.goto(`${web.base}/welcome`)
		await expect(page.getByTestId('welcome-get-started')).toBeVisible()

		replaceRelease()
		release()
		await page.evaluate(() => {
			history.pushState(null, '', '/consent')
			dispatchEvent(new PopStateEvent('popstate'))
		})

		await expect(page.locator('.consent-card').first()).toBeVisible()
		expect(documents()).toBe(1)
		expect(store.served).toContainEqual(
			expect.stringMatching(/^\/assets\/consent-route-/),
		)
	})
})

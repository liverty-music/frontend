/**
 * A service worker installed while a release rolls out. The web servers of the
 * previous and of the new release both answer then, so a file whose name stays
 * the same across releases can come from either. Here the worker's own release
 * is the build in `dist/`, and `/index.html` answers with another release's
 * page, as the other release's server would.
 */
import { existsSync, readFileSync, statSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { extname, join, resolve } from 'node:path'

import { type BrowserContext, expect, type Page, test } from '../support/test'

const SPEC = 'components/infrastructure/fan/web/global/service-worker'

const TYPES: Record<string, string> = {
	'.css': 'text/css',
	'.html': 'text/html; charset=utf-8',
	'.js': 'text/javascript',
	'.json': 'application/json',
	'.webmanifest': 'application/manifest+json',
	'.webp': 'image/webp',
	'.woff2': 'font/woff2',
}

/** Serves `dist/` as the fan app's server does, except for `/index.html`. */
function startServer(dist: string): Promise<Server> {
	const page = readFileSync(join(dist, 'index.html'), 'utf8')
	// The other release built its files under other names.
	const otherPage = page.replace(
		/(\/assets\/[\w.-]+?)\.(js|css)"/g,
		'$1-other.$2"',
	)
	const server = createServer((req, res) => {
		const path = new URL(req.url ?? '/', 'http://app').pathname
		if (path === '/index.html') {
			res.writeHead(200, {
				'Content-Type': TYPES['.html'],
				'Cache-Control': 'no-cache',
			})
			res.end(otherPage)
			return
		}
		const file = join(dist, path)
		if (existsSync(file) && statSync(file).isFile()) {
			res.writeHead(200, {
				'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream',
				'Cache-Control': 'no-cache',
			})
			res.end(readFileSync(file))
			return
		}
		if (path.startsWith('/assets/')) {
			res.writeHead(404, { 'Cache-Control': 'no-store' })
			res.end()
			return
		}
		res.writeHead(200, {
			'Content-Type': TYPES['.html'],
			'Cache-Control': 'no-cache',
		})
		res.end(page)
	})
	return new Promise((done) =>
		server.listen(0, '127.0.0.1', () => done(server)),
	)
}

// Nothing leaves this machine, the worker's requests included.
test.use({
	launchOptions: {
		args: ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost'],
	},
})

let server: Server
let origin = ''

test.beforeAll(async () => {
	server = await startServer(resolve('dist'))
	origin = `http://localhost:${(server.address() as AddressInfo).port}`
})

test.afterAll(() => {
	server?.close()
})

/** The paths the worker stored ahead. */
function storedPaths(page: Page): Promise<string[]> {
	return page.evaluate(async () => {
		const name = (await caches.keys()).find((key) =>
			key.startsWith('workbox-precache'),
		)
		if (!name) return []
		const requests = await (await caches.open(name)).keys()
		return requests.map((request) => new URL(request.url).pathname)
	})
}

/** Installs the worker and loads the app once under its control. */
async function install(context: BrowserContext): Promise<Page> {
	const page = await context.newPage()
	await page.goto(`${origin}/welcome`)
	await page.evaluate(() => navigator.serviceWorker.ready)
	await expect
		.poll(async () => (await storedPaths(page)).length, { timeout: 30_000 })
		.toBeGreaterThan(0)
	// Under the worker's control the configuration is kept.
	await page.reload()
	await expect(page.getByTestId('welcome-get-started')).toBeVisible()
	await expect
		.poll(() => page.evaluate(() => caches.has('config-offline')))
		.toBe(true)
	return page
}

test(`every file the offline page names is stored @spec ${SPEC} "Installed while a release rolls out"`, async ({
	context,
}) => {
	const page = await install(context)
	const stored = await storedPaths(page)

	await context.setOffline(true)
	const answer = await page.goto(`${origin}/tickets`)
	const html = (await answer?.text()) ?? ''

	const named = [...html.matchAll(/(?:src|href)="(\/[^"]+\.(?:js|css))"/g)].map(
		(match) => match[1],
	)
	expect(named.length).toBeGreaterThan(2)
	expect(named.filter((path) => !stored.includes(path))).toEqual([])
})

test(`the app starts offline with the browser cache empty @spec ${SPEC} "Offline start after such an installation"`, async ({
	context,
}) => {
	const page = await install(context)
	const session = await context.newCDPSession(page)
	await session.send('Network.clearBrowserCache')
	await context.setOffline(true)

	const offline = await context.newPage()
	await offline.goto(`${origin}/tickets`)

	await expect(offline.locator('tickets-route')).toBeVisible()
	await expect(offline.locator('.startup-error')).toHaveCount(0)
})

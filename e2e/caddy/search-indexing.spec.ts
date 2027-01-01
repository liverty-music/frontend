/**
 * What the fan web's Caddy tells search engines, and what its two requests to
 * fan-api pass on. The Vite servers never read the Caddyfile, so these run the
 * production build behind the Caddy image the Dockerfile ships, with a stand-in
 * for fan-api.
 *
 * Needs Docker and a build in `dist/`:
 *   bun run build && bun run test:caddy
 */
import { execFileSync } from 'node:child_process'
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { resolve } from 'node:path'

import { expect, test } from '@playwright/test'

import { pullImage } from '../../scripts/pull-image.lib'
import { ROUTE_SPECS, type RouteName } from '../../src/route-specs'
import { caddyImageOf } from './caddy-image'

const ORIGIN = 'https://liverty-music.app'
const EVENT_ID = '0190a000-0000-7000-8000-000000000001'

const SITEMAP = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${ORIGIN}/welcome</loc></url></urlset>`

const PREVIEW = `<title>The Band - Liverty Music</title>
<meta name="description" content="11/20 at The Hall">`

/** The screens a search engine may index; every other screen is `noindex`. */
const INDEXABLE: readonly RouteName[] = [
	'welcome',
	'concert',
	'sign-in-help',
	// The analytics settings of whoever reads it; public and linkable.
	'consent',
	'legal/terms',
	'legal/privacy',
	'legal/licenses',
	'legal/commercial-transactions',
]

let upstream: Server
/** What fan-api received, in order. */
const received: { url: string; headers: IncomingHttpHeaders }[] = []
let container = ''
let base = ''

test.beforeAll(async () => {
	// The first pull on a machine downloads the image, which took over
	// 70 seconds on a CI runner; how fast the registry answers is not under test.
	test.setTimeout(5 * 60 * 1000)
	upstream = createServer((req, res) => {
		received.push({ url: req.url ?? '', headers: req.headers })
		if (req.url === '/sitemap.xml') {
			res.writeHead(200, {
				'Content-Type': 'application/xml; charset=utf-8',
			})
			res.end(SITEMAP)
		} else if (req.url === `/link-preview/concerts/${EVENT_ID}`) {
			res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
			res.end(PREVIEW)
		} else {
			res.writeHead(404)
			res.end()
		}
	})
	await new Promise<void>((done) => upstream.listen(0, '0.0.0.0', done))
	const { port } = upstream.address() as AddressInfo

	const image = caddyImageOf('Dockerfile')
	await pullImage(image)
	container = execFileSync('docker', [
		'run',
		'--detach',
		'--rm',
		'--publish=127.0.0.1::80',
		'--add-host=host.docker.internal:host-gateway',
		`--env=FAN_API_UPSTREAM=host.docker.internal:${port}`,
		`--volume=${resolve('dist')}:/srv:ro`,
		`--volume=${resolve('Caddyfile')}:/etc/caddy/Caddyfile:ro`,
		image,
	])
		.toString()
		.trim()
	const published = execFileSync('docker', ['port', container, '80/tcp'])
		.toString()
		.split('\n')[0]
	base = `http://${published}`
	await expect
		.poll(
			() =>
				fetch(`${base}/config.json`).then(
					(r) => r.status,
					() => 0,
				),
			{ message: 'Caddy to answer', timeout: 20_000 },
		)
		.toBe(200)
})

test.afterAll(() => {
	if (container) execFileSync('docker', ['rm', '--force', container])
	upstream?.close()
})

/** Every value `pattern` captures in the document, comments left out. */
function all(html: string, pattern: RegExp): string[] {
	// Split rather than replace, so no "<!--" can be left behind.
	const [before, ...comments] = html.split('<!--')
	const markup = [
		before,
		...comments.map((part) => part.split('-->').slice(1).join('-->')),
	].join('')
	return [...markup.matchAll(pattern)].map((m) => m[1])
}
const titles = (html: string) => all(html, /<title>([^<]*)<\/title>/g)
const descriptions = (html: string) =>
	all(html, /<meta name="description" content="([^"]*)"/g)
const canonicals = (html: string) =>
	all(html, /<link rel="canonical" href="([^"]*)"/g)

/** An address of a route, its parameters filled in. */
const addressOf = (name: RouteName) =>
	`/${ROUTE_SPECS[name].path.replace(/:\w+/g, EVENT_ID)}`

test('robots.txt is plain text, disallows nothing and names the sitemap', async ({
	request,
}) => {
	// @spec components/infrastructure/fan/web/global/search-indexing "robots.txt"
	const response = await request.get(`${base}/robots.txt`)

	expect(response.status()).toBe(200)
	expect(response.headers()['content-type']).toContain('text/plain')
	const lines = (await response.text())
		.split('\n')
		.filter((line) => line && !line.startsWith('#'))
	expect(lines).toEqual([
		'User-agent: *',
		'Disallow:',
		`Sitemap: ${ORIGIN}/sitemap.xml`,
	])
})

test('a page that needs an account is served as not to be indexed', async ({
	request,
}) => {
	// @spec components/infrastructure/fan/web/global/search-indexing "Account page linked from elsewhere"
	const response = await request.get(`${base}/timetable`)

	expect(response.status()).toBe(200)
	expect(response.headers()['x-robots-tag']).toBe('noindex')
	expect(canonicals(await response.text())).toEqual([`${ORIGIN}/timetable`])
})

test('every screen is either indexable or noindex', async ({ request }) => {
	for (const name of Object.keys(ROUTE_SPECS) as RouteName[]) {
		const response = await request.get(`${base}${addressOf(name)}`)
		expect(
			response.headers()['x-robots-tag'],
			`X-Robots-Tag of ${addressOf(name)}`,
		).toBe(INDEXABLE.includes(name) ? undefined : 'noindex')
	}
})

test('a campaign address of a concert page names the plain address', async ({
	request,
}) => {
	// @spec components/infrastructure/fan/web/global/search-indexing "Campaign address of a Concert page"
	const response = await request.get(
		`${base}/concerts/${EVENT_ID}?utm_source=share&utm_campaign=concert`,
	)
	const html = await response.text()

	expect(response.headers()['x-robots-tag']).toBeUndefined()
	expect(canonicals(html)).toEqual([`${ORIGIN}/concerts/${EVENT_ID}`])
	expect(titles(html)).toEqual(['The Band - Liverty Music'])
	expect(descriptions(html)).toEqual(['11/20 at The Hall'])
})

test('a page without its own tags has the one title and description of the site', async ({
	request,
}) => {
	for (const path of ['/', '/welcome', '/concerts/unknown']) {
		const response = await request.get(`${base}${path}`)
		const html = await response.text()

		expect(response.headers()['content-type']).toContain('text/html')
		expect(response.headers()['cache-control']).toBe('no-cache')
		expect(titles(html), path).toEqual(['Liverty Music'])
		expect(descriptions(html), path).toHaveLength(1)
		expect(canonicals(html), path).toEqual([`${ORIGIN}${path}`])
	}
})

test('a path cannot write markup into the canonical address', async ({
	request,
}) => {
	const response = await request.get(`${base}/%22%3E%3Cscript%3E&x`)

	expect(canonicals(await response.text())).toEqual([
		`${ORIGIN}/%22%3E%3Cscript%3E&amp;x`,
	])
})

test("/sitemap.xml is fan-api's XML", async ({ request }) => {
	const response = await request.get(`${base}/sitemap.xml`)

	expect(response.status()).toBe(200)
	expect(response.headers()['content-type']).toContain('application/xml')
	expect(await response.text()).toBe(SITEMAP)
})

test('fan-api receives no client address that a caller wrote', async ({
	request,
}) => {
	// @spec components/infrastructure/backend/process/client-address "Caller writes the header on a request the fan app passes on"
	// The load balancer writes the header on the requests it passes to an API;
	// these reach fan-api through this server, which it does not rewrite.
	received.length = 0
	const headers = { 'X-Client-Address': '192.0.2.77' }

	await request.get(`${base}/sitemap.xml`, { headers })
	await request.get(`${base}/concerts/${EVENT_ID}`, { headers })
	await request.get(`${base}/__link-preview/concerts/${EVENT_ID}`, { headers })

	expect(received.map(({ url }) => url)).toEqual([
		'/sitemap.xml',
		`/link-preview/concerts/${EVENT_ID}`,
		`/link-preview/concerts/${EVENT_ID}`,
	])
	expect(received.map((r) => r.headers['x-client-address'])).toEqual([
		undefined,
		undefined,
		undefined,
	])
})

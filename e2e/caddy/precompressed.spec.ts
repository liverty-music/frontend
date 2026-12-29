/**
 * Which files the fan web's Caddy sends from the brotli copy the build wrote
 * (scripts/precompress.ts), on the Caddy image the Dockerfile ships. Caddy's
 * own `encode` offers zstd and gzip only, so an answer in brotli is that copy.
 *
 * Only the fan app holds text files outside `/assets/`; the other apps' roots
 * hold their page, `config.json` and images there.
 *
 * Needs Docker and a build in `dist/`:
 *   bun run build && bun run test:caddy
 */
import { execFileSync } from 'node:child_process'
import {
	chmodSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative, resolve } from 'node:path'

import { expect, test } from '@playwright/test'

import { pullImage } from '../../scripts/pull-image.lib'
import { caddyImageOf } from './caddy-image'

const SPEC = 'components/infrastructure/fan/web/global/page-delivery'

/** What the environment mounts over the build's `config.json`. */
const ENVIRONMENT_CONFIG = `${JSON.stringify({
	apiBaseUrl: 'https://api.of-this-environment.example',
})}\n`

let container = ''
let base = ''
let mounted = ''

test.beforeAll(async () => {
	// The first pull on a machine downloads the image, which took over
	// 70 seconds on a CI runner; how fast the registry answers is not under test.
	test.setTimeout(5 * 60 * 1000)
	mounted = mkdtempSync(join(tmpdir(), 'environment-'))
	// Caddy runs as another user than the one that writes the file.
	chmodSync(mounted, 0o755)
	writeFileSync(join(mounted, 'config.json'), ENVIRONMENT_CONFIG)

	const image = caddyImageOf('Dockerfile')
	await pullImage(image)
	container = execFileSync('docker', [
		'run',
		'--detach',
		'--rm',
		'--publish=127.0.0.1::80',
		`--volume=${resolve('dist')}:/srv:ro`,
		`--volume=${join(mounted, 'config.json')}:/srv/config.json:ro`,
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
	if (mounted) rmSync(mounted, { recursive: true, force: true })
})

const isText = (content: Uint8Array): boolean => {
	try {
		new TextDecoder('utf-8', { fatal: true }).decode(content)
		return true
	} catch {
		return false
	}
}

/**
 * The build's text files that are the same for each request: not a page, which
 * is written per request, nor `config.json`, which the environment replaces.
 */
const unchangedTextFiles = (): string[] =>
	readdirSync(resolve('dist'), { recursive: true, withFileTypes: true })
		.filter((entry) => entry.isFile() && !/\.(br|html)$/.test(entry.name))
		.map((entry) =>
			relative(resolve('dist'), join(entry.parentPath, entry.name)),
		)
		.filter(
			(name) =>
				name !== 'config.json' && isText(readFileSync(resolve('dist', name))),
		)

/** As a browser that accepts brotli asks; `fetch` decompresses the answer. */
const request = (path: string) =>
	fetch(`${base}/${path}`, { headers: { 'Accept-Encoding': 'br' } })

// The service worker, and every other file the requirement covers.
test(`@spec ${SPEC} "The service worker is requested"`, async () => {
	const files = unchangedTextFiles()
	expect(files).toEqual(
		expect.arrayContaining(['sw.js', 'manifest.webmanifest', 'robots.txt']),
	)

	// The service worker first: its failure is the one to read.
	for (const name of ['sw.js', ...files.filter((file) => file !== 'sw.js')]) {
		const response = await request(name)
		expect(response.status, name).toBe(200)
		expect(response.headers.get('content-encoding'), name).toBe('br')
		expect(
			Buffer.from(await response.arrayBuffer()).equals(
				readFileSync(resolve('dist', name)),
			),
			`${name} decompresses to the build's file`,
		).toBe(true)
	}
})

test(`@spec ${SPEC} "The configuration of the environment"`, async () => {
	const response = await request('config.json')

	expect(response.status).toBe(200)
	expect(await response.text()).toBe(ENVIRONMENT_CONFIG)
})

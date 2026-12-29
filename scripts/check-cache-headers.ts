/**
 * Checks the `Cache-Control` each web image's server sends, by running the
 * Dockerfile's Caddy image with that app's Caddyfile over a stand-in build.
 *
 * The load balancer's CDN follows these headers: a page document cached for
 * any time would keep serving the previous release after a deploy. A built file
 * under `assets/` changes its name with its content, so every app's server
 * lets it be cached for a year.
 *
 * Needs Docker. Run: `bun scripts/check-cache-headers.ts`
 */
import { execFileSync } from 'node:child_process'
import {
	chmodSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import { pullImage } from './pull-image.lib'

const IMMUTABLE = 'public, max-age=31536000, immutable'
const REVALIDATE = 'no-cache'

type Expectation = { path: string; cacheControl: string | null; status: number }

type App = { caddyfile: string; entry: string; expect: Expectation[] }

const page = (path: string): Expectation => ({
	path,
	cacheControl: REVALIDATE,
	status: 200,
})
/** A file whose name stays the same across releases. */
const unhashed = (path: string): Expectation => ({
	path,
	cacheControl: REVALIDATE,
	status: 200,
})
const builtFiles: Expectation[] = [
	{ path: '/assets/main-abc123.js', cacheControl: IMMUTABLE, status: 200 },
	{ path: '/assets/main-abc123.css', cacheControl: IMMUTABLE, status: 200 },
]
const unhashedFiles = [
	// @spec components/infrastructure/fan/web/global/page-delivery "A file with an unchanging name"
	unhashed('/favicon.ico'),
	unhashed('/manifest.webmanifest'),
	unhashed('/config-prefetch.js'),
	unhashed('/start-guard.js'),
]
const missingAsset: Expectation = {
	path: '/assets/gone-0000.js',
	cacheControl: 'no-store',
	status: 404,
}

const apps: App[] = [
	{
		caddyfile: 'Caddyfile',
		entry: 'index.html',
		expect: [
			page('/'),
			page('/index.html'),
			page('/timetable'),
			page('/concerts/abc'),
			unhashed('/sw.js'),
			...unhashedFiles,
			{ path: '/config.json', cacheControl: 'no-store', status: 200 },
			...builtFiles,
			missingAsset,
		],
	},
	{
		caddyfile: 'Caddyfile.admin',
		entry: 'admin.html',
		expect: [
			page('/events'),
			page('/admin.html'),
			...builtFiles,
			missingAsset,
			...unhashedFiles,
		],
	},
	{
		caddyfile: 'Caddyfile.organizer',
		entry: 'organizer.html',
		expect: [
			page('/events'),
			page('/organizer.html'),
			...builtFiles,
			missingAsset,
			...unhashedFiles,
		],
	},
	{
		caddyfile: 'Caddyfile.reception',
		entry: 'reception.html',
		expect: [
			page('/'),
			page('/reception.html'),
			...builtFiles,
			missingAsset,
			...unhashedFiles,
		],
	},
]

const image = /^FROM (caddy:\S+)$/m.exec(
	readFileSync('Dockerfile', 'utf8'),
)?.[1]
if (!image) throw new Error('No caddy image in Dockerfile')

/**
 * Where a server asks for a built file it lacks: nothing listens there, so the
 * check never reaches production's asset store.
 * `e2e/caddy/asset-store.spec.ts` checks what a store that answers gives.
 */
const ASSET_STORE = 'http://127.0.0.1:9'

const docker = (...args: string[]) =>
	execFileSync('docker', args, { encoding: 'utf8' }).trim()

/** A directory shaped like the app's build output. */
function standInBuild(entry: string): string {
	const root = mkdtempSync(join(tmpdir(), 'cache-headers-'))
	chmodSync(root, 0o755)
	mkdirSync(join(root, 'assets'))
	writeFileSync(join(root, entry), '<!doctype html><title>stand-in</title>')
	for (const name of [
		'sw.js',
		'config.json',
		'favicon.ico',
		'manifest.webmanifest',
		'config-prefetch.js',
		'start-guard.js',
	]) {
		writeFileSync(join(root, name), '// stand-in')
	}
	writeFileSync(join(root, 'assets/main-abc123.js'), '// stand-in')
	writeFileSync(join(root, 'assets/main-abc123.css'), '/* stand-in */')
	return root
}

async function waitForServer(origin: string): Promise<void> {
	const deadline = Date.now() + 15_000
	for (;;) {
		try {
			await fetch(origin)
			return
		} catch (err) {
			if (Date.now() > deadline) {
				throw new Error(`Caddy did not answer on ${origin}`, { cause: err })
			}
			await new Promise((done) => setTimeout(done, 200))
		}
	}
}

await pullImage(image)

const failures: string[] = []
for (const app of apps) {
	const root = standInBuild(app.entry)
	const id = docker(
		'run',
		'--detach',
		'--publish',
		'127.0.0.1::80',
		'--env',
		`ASSET_STORE=${ASSET_STORE}`,
		'--volume',
		`${resolve(app.caddyfile)}:/etc/caddy/Caddyfile:ro`,
		'--volume',
		`${root}:/srv:ro`,
		image,
	)
	try {
		const origin = `http://${docker('port', id, '80/tcp').split('\n')[0]}`
		await waitForServer(origin)
		for (const want of app.expect) {
			const response = await fetch(origin + want.path)
			const got = response.headers.get('cache-control')
			if (response.status !== want.status || got !== want.cacheControl) {
				failures.push(
					`${app.caddyfile} ${want.path}: got ${response.status} "${got}", want ${want.status} "${want.cacheControl}"`,
				)
			}
		}
	} finally {
		docker('rm', '--force', id)
		rmSync(root, { recursive: true, force: true })
	}
}

if (failures.length > 0) {
	console.error(`FAIL:\n  ${failures.join('\n  ')}`)
	process.exit(1)
}
console.log('OK: every web image sends the expected Cache-Control.')

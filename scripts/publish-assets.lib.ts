/**
 * Puts the built files of an image into the asset store and checks that each one
 * can be loaded from there (OpenSpec change keep-every-release-loadable, design
 * D3 and D4). The web servers answer from the store for the files of releases
 * other than their own, so a release that cannot fill it must not roll out.
 */
import { spawn } from 'node:child_process'
import { readdir, readFile } from 'node:fs/promises'
import { extname, join, relative, sep } from 'node:path'

/** What the web servers send for their own built files (`Caddyfile`). */
export const CACHE_CONTROL = 'public, max-age=31536000, immutable'

/** The types the web servers send for the files a build writes. */
const CONTENT_TYPES: Readonly<Record<string, string>> = {
	'.css': 'text/css; charset=utf-8',
	'.html': 'text/html; charset=utf-8',
	'.ico': 'image/x-icon',
	'.jpg': 'image/jpeg',
	'.js': 'text/javascript; charset=utf-8',
	'.json': 'application/json',
	'.png': 'image/png',
	'.svg': 'image/svg+xml',
	'.wasm': 'application/wasm',
	'.webp': 'image/webp',
	'.woff': 'font/woff',
	'.woff2': 'font/woff2',
}

export type Store = {
	/** The Cloud Storage API, `https://storage.googleapis.com`. */
	api: string
	bucket: string
	/** An access token that may create objects in the bucket. */
	token: string
	/** The public address the files are served at, without `/assets/`. */
	origin: string
}

type BuiltFile = {
	name: string
	type: string
	content: Uint8Array<ArrayBuffer>
}

/** Takes `/srv/assets` out of `image` and into `dir`/srv/assets, with `crane`. */
export function extractAssets(image: string, dir: string): Promise<void> {
	// The image and the directory are arguments of the script, not text in it.
	const script = 'crane export "$1" - | tar -x -C "$2" srv/assets'
	const shell = spawn(
		'bash',
		['-o', 'pipefail', '-c', script, 'bash', image, dir],
		{ stdio: ['ignore', 'inherit', 'inherit'] },
	)
	return new Promise((done, fail) => {
		shell.on('error', fail)
		shell.on('close', (code) =>
			code === 0
				? done()
				: fail(new Error(`crane export ${image} | tar exited with ${code}`)),
		)
	})
}

/**
 * The files to publish: every file under `dir` but the `.br` copies the web
 * servers keep for themselves; the CDN compresses on its own. A file of a type
 * the build does not write fails, since the store would serve it as a guess.
 */
async function builtFiles(dir: string): Promise<BuiltFile[]> {
	const entries = await readdir(dir, { recursive: true, withFileTypes: true })
	const paths = entries
		.filter((entry) => entry.isFile() && !entry.name.endsWith('.br'))
		.map((entry) => join(entry.parentPath, entry.name))
	if (paths.length === 0) throw new Error(`no built files under ${dir}`)
	return Promise.all(
		paths.sort().map(async (path) => {
			const type = CONTENT_TYPES[extname(path)]
			if (!type) throw new Error(`no content type for ${path}`)
			return {
				name: `assets/${relative(dir, path).split(sep).join('/')}`,
				type,
				content: new Uint8Array(await readFile(path)),
			}
		}),
	)
}

const ATTEMPTS = 3

/**
 * `fetch`, again after a network error, 429 or a server error. A repeated upload
 * is safe: it cannot replace an object.
 */
async function request(url: string, init?: RequestInit): Promise<Response> {
	for (let attempt = 1; ; attempt++) {
		try {
			const response = await fetch(url, init)
			const transient = response.status === 429 || response.status >= 500
			if (!transient || attempt === ATTEMPTS) return response
		} catch (err) {
			if (attempt === ATTEMPTS) throw err
		}
		await new Promise((done) => setTimeout(done, 1000 * attempt))
	}
}

/**
 * Creates the object unless its name is taken: `ifGenerationMatch=0` "makes the
 * operation succeed only if there are no live versions of the object"
 * (https://docs.cloud.google.com/storage/docs/json_api/v1/objects/insert).
 * Returns whether it was created.
 */
async function upload(store: Store, file: BuiltFile): Promise<boolean> {
	const boundary = 'built-file-7f1c9d2e4b8a'
	const metadata = JSON.stringify({
		name: file.name,
		contentType: file.type,
		cacheControl: CACHE_CONTROL,
	})
	const body = Buffer.concat([
		Buffer.from(
			`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadata}\r\n` +
				`--${boundary}\r\nContent-Type: ${file.type}\r\n\r\n`,
		),
		file.content,
		Buffer.from(`\r\n--${boundary}--\r\n`),
	])
	const response = await request(
		`${store.api}/upload/storage/v1/b/${store.bucket}/o?uploadType=multipart&ifGenerationMatch=0`,
		{
			method: 'POST',
			headers: {
				Authorization: `Bearer ${store.token}`,
				'Content-Type': `multipart/related; boundary=${boundary}`,
			},
			body,
		},
	)
	if (response.status === 412) return false
	if (!response.ok) {
		throw new Error(
			`upload of ${file.name} answered ${response.status}: ${await response.text()}`,
		)
	}
	return true
}

/** What is wrong with the stored file as a browser gets it, if anything. */
async function fault(
	store: Store,
	file: BuiltFile,
): Promise<string | undefined> {
	const response = await request(`${store.origin}/${file.name}`, {
		headers: { 'Accept-Encoding': 'identity' },
	})
	if (response.status !== 200) return `answered ${response.status}`
	const type = response.headers.get('content-type')
	if (type !== file.type) return `served as ${type}`
	const cache = response.headers.get('cache-control')
	if (cache !== CACHE_CONTROL) return `served with Cache-Control ${cache}`
	const content = new Uint8Array(await response.arrayBuffer())
	if (!Buffer.from(content).equals(Buffer.from(file.content)))
		return 'holds other content'
	return undefined
}

/**
 * The requests in flight at once. The time goes to the distance between the
 * runner and the bucket, not to the files: eight at a time, each group waiting
 * for its slowest, took about 45 s of a release for 293 files.
 */
const CONCURRENCY = 32

/** Runs `task` over `items`, `CONCURRENCY` at a time, and keeps their order. */
async function concurrently<T, R>(
	items: readonly T[],
	task: (item: T) => Promise<R>,
): Promise<R[]> {
	const results: R[] = new Array(items.length)
	const queue = items.entries()
	async function work(): Promise<void> {
		for (const [i, item] of queue) results[i] = await task(item)
	}
	await Promise.all(Array.from({ length: CONCURRENCY }, work))
	return results
}

/**
 * Uploads the built files under `dir` and loads each of them back. Throws, naming
 * the files, when one cannot be loaded as the image holds it; a name that already
 * holds other content is one of those, since an upload replaces nothing.
 */
export async function publishAssets(
	dir: string,
	store: Store,
): Promise<{ created: number; present: number }> {
	const files = await builtFiles(dir)
	const created = await concurrently(files, (file) => upload(store, file))
	const faults = await concurrently(files, async (file) => {
		const problem = await fault(store, file)
		return problem && `${store.origin}/${file.name} ${problem}`
	})
	const found = faults.filter(Boolean)
	if (found.length > 0) {
		throw new Error(`the asset store cannot serve:\n${found.join('\n')}`)
	}
	const count = created.filter(Boolean).length
	return { created: count, present: files.length - count }
}

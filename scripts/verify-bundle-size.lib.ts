import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

import { offlinePage } from './build.lib'
import { chunkImports } from './chunk-imports.lib'

/**
 * The routes whose modules the fan app loads at start-up, besides the entry:
 * the bottom navigation's tabs are `import()`ed when the route table is built.
 */
export const START_UP_ROUTES = [
	'discovery-route',
	'my-artists-route',
	'tickets-route',
	'timetable-route',
]

// 344 kB when the budget was set (frontend#962), with 5% to spare.
export const BUDGET_BYTES = 360_000

// 32 kB when the budget was set: the CSS of every screen (see
// `unusedStylesheets` in build.lib.ts). Fonts and images do not fit in it.
export const STYLESHEET_BUDGET_BYTES = 50_000

/**
 * Chunks the first screen does not use, loaded after it (or when a feature
 * opens). Each is the name the build gives the chunk of the module's dynamic
 * import. A module that something imports statically is merged into that
 * importer's chunk and has no chunk of its own, so a missing chunk is as much
 * a regression as one in the start-up set.
 */
export const DEFERRED_CHUNKS = [
	// The OpenTelemetry SDK, started beside the bootstrap (`src/main.ts`).
	'otel-init',
	// web-vitals, registered after the first screen (`src/main.ts`).
	'web-vitals.attribution',
	// The QR encoder, loaded when the first entry code opens.
	'qr-svg',
]

/**
 * What is wrong with the deferred chunks of a build: one that has no chunk of
 * its own (it is imported statically), that the start-up set loads, or that
 * the service worker does not precache (the entry code must work at a venue
 * with no connection, so the QR encoder has to be on the device already).
 */
export function deferredChunkProblems(
	assets: string[],
	startUp: string[],
	serviceWorker: string,
): string[] {
	const problems: string[] = []
	for (const name of DEFERRED_CHUNKS) {
		const chunk = new RegExp(`^${name}-[\\w-]+\\.js$`)
		const file = assets.find((f) => chunk.test(f))
		if (!file) {
			problems.push(
				`${name}: no chunk of its own, so it is imported statically`,
			)
		} else if (startUp.some((f) => chunk.test(f))) {
			problems.push(`${name}: loaded at start-up`)
		} else if (!serviceWorker.includes(file)) {
			problems.push(`${name}: not in the service worker precache`)
		}
	}
	return problems
}

/**
 * Whether JavaScript embeds `text` inside a base64 string (a generated file
 * descriptor), whatever its alignment in the encoded bytes.
 */
export function embedsBase64(source: string, text: string): boolean {
	for (let pad = 0; pad < 3; pad++) {
		const encoded = Buffer.from(' '.repeat(pad) + text).toString('base64')
		// The first quad mixes the padding in and the last may be padded: leave
		// both out, and what remains is the same wherever the text begins.
		const core = encoded.slice(4, encoded.length - 4)
		if (source.includes(core)) return true
	}
	return false
}

/**
 * Generated descriptors the start-up files must not hold, each found by a name
 * only it contains: what the first RPC needs is loaded with the first RPC.
 */
const DEFERRED_DESCRIPTORS = [
	{
		// For the validator; the clients carry only the stub of
		// `scripts/vite-plugin-validate-descriptor.ts`, and `FieldRules` is a
		// message only the real descriptor defines.
		what: 'the descriptor of buf/validate/validate.proto',
		text: 'buf.validate.FieldRules',
	},
	{
		// For the clients of `src/adapter/rpc/clients.ts`, each loaded at its first
		// call. Every descriptor of the backend's API names its package.
		what: "the generated code of the backend's API",
		text: 'liverty_music.',
	},
]

/** The deferred descriptors a build's start-up files hold. */
export function descriptorProblems(sources: string[]): string[] {
	return DEFERRED_DESCRIPTORS.filter(({ text }) =>
		sources.some((source) => embedsBase64(source, text)),
	).map(({ what }) => `${what} is in the start-up files`)
}

/** Whether the size is within the budget, and a line that says both. */
export function judge(
	bytes: number,
	budget: number,
): { ok: boolean; report: string } {
	const kB = (n: number) => `${(n / 1000).toFixed(1)} kB`
	return {
		ok: bytes <= budget,
		report: `${kB(bytes)} brotli (budget ${kB(budget)})`,
	}
}

/** The size of the brotli copy Caddy serves for a file (`precompress.ts`). */
function brotliBytes(path: string): number {
	if (!existsSync(`${path}.br`)) throw new Error(`Missing ${path}.br`)
	return statSync(`${path}.br`).size
}

/**
 * The brotli bytes of the stylesheets `index.html` links: they hold back the
 * first paint and the entry script, and the build puts every screen's CSS there.
 */
export function startUpStylesheets(dist: string): {
	files: string[]
	bytes: number
} {
	const html = readFileSync(join(dist, 'index.html'), 'utf8')
	const files = [...html.matchAll(/"\/assets\/([\w.-]+\.css)"/g)].map(
		(m) => m[1],
	)
	if (files.length === 0) throw new Error('index.html names no stylesheet')
	const bytes = files.reduce(
		(sum, file) => sum + brotliBytes(join(dist, 'assets', file)),
		0,
	)
	return { files, bytes }
}

/**
 * The brotli bytes of the JavaScript the fan app loads before its first screen:
 * the entry and module preloads of `index.html`, the start-up routes, and what
 * those import statically. Dynamic imports are left out.
 */
export function startUpScripts(dist: string): {
	files: string[]
	bytes: number
} {
	const assets = join(dist, 'assets')
	// Without the web server's lines, which name the chunks of every screen.
	const html = offlinePage(readFileSync(join(dist, 'index.html'), 'utf8'))
	const queue = [...html.matchAll(/"\/assets\/([\w.-]+\.js)"/g)].map(
		(m) => m[1],
	)
	if (queue.length === 0) throw new Error('index.html names no script')
	const names = readdirSync(assets)
	for (const route of START_UP_ROUTES) {
		const chunk = names.find((n) =>
			new RegExp(`^${route}-[\\w-]+\\.js$`).test(n),
		)
		if (!chunk) throw new Error(`No chunk for ${route} under ${assets}`)
		queue.push(chunk)
	}

	const files = new Set<string>()
	let bytes = 0
	for (const name of queue) {
		if (files.has(name)) continue
		files.add(name)
		const path = join(assets, name)
		bytes += brotliBytes(path)
		const { statics } = chunkImports(
			readFileSync(path, 'utf8'),
			`assets/${name}`,
		)
		queue.push(...statics.map((file) => file.replace(/^assets\//, '')))
	}
	return { files: [...files], bytes }
}

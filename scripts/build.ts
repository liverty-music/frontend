/**
 * The production build with `Bun.build`, the counterpart of `vite build` for
 * `index.html`, `admin.html` and `organizer.html` (`bun run build`; OpenSpec
 * change `adopt-bun-in-frontend-toolchain`, tasks 4.2 to 4.4). It writes `dist/`
 * in the shape the verifiers expect:
 *   - one build per entry, so each app's chunks stay in its own directory:
 *     `assets/` for the fan app, `assets/admin/` and `assets/organizer/` for
 *     the consoles. An app's code appears only in the chunks of its own build,
 *     which is what the fan service worker's precache and
 *     `verify:bundle-isolation` rely on (`vite.config.ts` reaches the same
 *     result by naming the chunks that hold admin or organizer modules);
 *   - `public/` copied as it is, and the references to it in the entry HTML kept
 *     as written (`/manifest.webmanifest`), except the classic scripts, which go
 *     under `assets/` with their content in their name.
 *
 * After the bundles it does what `vite.config.ts` has plugins for:
 *   - `define`s the `import.meta.env` constants Vite replaces (Bun leaves them,
 *     and `import.meta.env` is undefined in a browser);
 *   - fails when a fan chunk holds an admin or organizer source (`appIsolation`,
 *     read from the source maps, which Bun does not report per chunk);
 *   - with `POSTHOG_SOURCEMAP_API_KEY`, adds chunk IDs and uploads the source
 *     maps to PostHog Error Tracking with `hog`, then deletes them, and names
 *     the release in `index.html`; without it, deletes them at once, so the
 *     image holds none;
 *   - deletes the stylesheets nothing loads (`unusedStylesheets`);
 *   - has the fan app's page preload the chunks of the opened screen
 *     (`withRoutePreloads`);
 *   - writes the page the service worker answers offline with under `assets/`;
 *   - builds the start guard, the classic script the pages load first
 *     (`start-guard.lib.ts`);
 *   - builds `src/sw.ts` and injects the precache manifest with `workbox-build`
 *     (`VitePWA` `injectManifest`).
 *
 * Bun 1.5.0 resolves the root-absolute URLs of an entry HTML against the file
 * system (`Could not resolve: "/favicon.ico"`), and a plugin's `onResolve` does
 * not see them. So each entry is staged in `.bun-build/` first: references to
 * files of `public/` and to the classic scripts become `https://public.invalid/<file>`, which Bun leaves
 * alone like any other absolute URL, and the build output turns them back;
 * `/src/main.ts` becomes the relative path to the source.
 */
import {
	cpSync,
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'

import { ROOT_SCREEN, ROUTE_SPECS } from '../src/route-specs'
import {
	CLASSIC_SCRIPTS,
	contentName,
	FILE_LOADERS,
	leakedSource,
	offlinePage,
	routeChunks,
	stripSourceMapReference,
	unusedStylesheets,
	withBuildId,
	withRoutePreloads,
	workerScripts,
} from './build.lib'
import { viteEquivalents } from './bun-plugins'
import {
	filesWithReleaseId,
	injectChunkIds,
	uploadSourceMaps,
	withReleaseId,
} from './posthog-sourcemaps.lib'
import { buildStartGuard } from './start-guard.lib'

const root = resolve(import.meta.dir, '..')
const dist = join(root, 'dist')
const stage = join(root, '.bun-build')

/** An entry HTML and the directory of the chunks it loads, under `assets/`. */
const apps = [
	{ name: 'index', chunks: 'assets' },
	{ name: 'admin', chunks: 'assets/admin' },
	{ name: 'organizer', chunks: 'assets/organizer' },
]

const PUBLIC_MARK = 'https://public.invalid'

function stageEntry(name: string): string {
	const html = readFileSync(join(root, `${name}.html`), 'utf8').replace(
		/(href|src)="\/([^"/][^"]*)"/g,
		(match, attribute, path) => {
			// The classic scripts are not all in `public/`: the start guard is
			// built.
			if (
				existsSync(join(root, 'public', path)) ||
				(CLASSIC_SCRIPTS as readonly string[]).includes(path)
			) {
				return `${attribute}="${PUBLIC_MARK}/${path}"`
			}
			if (/\.(ts|js)$/.test(path)) return `${attribute}="../${path}"`
			return match
		},
	)
	const file = join(stage, `${name}.html`)
	writeFileSync(file, html)
	return file
}

/**
 * The values Vite gives `import.meta.env` in a build: `DEV` follows `NODE_ENV`
 * (the e2e preview build sets `development` to keep the `DEV` code), `MODE` is
 * the same name, and a `VITE_` variable is its value or `undefined`.
 */
function metaEnv(): Record<string, string> {
	const development = process.env.NODE_ENV === 'development'
	const define: Record<string, string> = {
		'import.meta.env.DEV': String(development),
		'import.meta.env.PROD': String(!development),
		'import.meta.env.MODE': JSON.stringify(
			development ? 'development' : 'production',
		),
	}
	for (const name of ['VITE_DEV_API_TARGET', 'VITE_DATE_ENGINE']) {
		const value = process.env[name]
		define[`import.meta.env.${name}`] =
			value === undefined ? 'undefined' : JSON.stringify(value)
	}
	return define
}

/** The files under `directory`, recursively. */
function filesUnder(directory: string): string[] {
	return readdirSync(directory, { withFileTypes: true, recursive: true })
		.filter((entry) => entry.isFile())
		.map((entry) => join(entry.parentPath, entry.name))
}

rmSync(dist, { recursive: true, force: true })
rmSync(stage, { recursive: true, force: true })
mkdirSync(stage, { recursive: true })

const workerUrls = await buildWorkers()

for (const { name, chunks } of apps) {
	const result = await Bun.build({
		entrypoints: [stageEntry(name)],
		outdir: dist,
		root: stage,
		splitting: true,
		minify: true,
		publicPath: '/',
		naming: {
			entry: '[name].[ext]',
			chunk: `${chunks}/[name]-[hash].[ext]`,
			asset: `${chunks}/[name]-[hash].[ext]`,
		},
		sourcemap: 'external',
		define: metaEnv(),
		loader: FILE_LOADERS,
		plugins: [viteEquivalents({ mode: 'build', workerUrls })],
	})
	if (!result.success) {
		for (const log of result.logs) console.error(String(log.message))
		process.exit(1)
	}
	const htmlFile = join(dist, `${name}.html`)
	writeFileSync(
		htmlFile,
		readFileSync(htmlFile, 'utf8').replaceAll(PUBLIC_MARK, ''),
	)
	if (name === 'index') {
		for (const output of result.outputs) {
			if (output.kind !== 'sourcemap') continue
			const { sources } = JSON.parse(await output.text()) as {
				sources: string[]
			}
			const leaked = leakedSource(root, output.path, sources)
			if (leaked) {
				console.error(`[build] ${output.path} holds ${leaked}`)
				process.exit(1)
			}
		}
	}
	console.log(`[build] ${name}: ${result.outputs.length} files`)
}

const releaseId = await handleSourceMaps()
if (releaseId) {
	const page = join(dist, 'index.html')
	writeFileSync(page, withReleaseId(readFileSync(page, 'utf8'), releaseId))
}
removeUnusedStylesheets()
cpSync(join(root, 'public'), dist, { recursive: true })
writeFileSync(
	join(dist, 'start-guard.js'),
	await buildStartGuard({
		development: process.env.NODE_ENV === 'development',
	}),
)
nameBuild()
nameClassicScripts()
preloadRoutes()
await buildServiceWorker(writeOfflinePage())
rmSync(stage, { recursive: true, force: true })

/**
 * Builds each worker script the app names with
 * `new Worker(new URL('./x.ts', import.meta.url))` as an entry of its own, so
 * the page can load it (see `workerScripts`). Returns each script's public URL.
 */
async function buildWorkers(): Promise<Map<string, string>> {
	const urls = new Map<string, string>()
	const sources = ['src', 'shared', 'admin', 'organizer'].flatMap((dir) =>
		filesUnder(join(root, dir)).filter((file) => /\.ts$/.test(file)),
	)
	const scripts = new Set(
		sources.flatMap((file) =>
			workerScripts(readFileSync(file, 'utf8'), dirname(file)),
		),
	)
	for (const script of scripts) {
		const result = await Bun.build({
			entrypoints: [script],
			outdir: dist,
			root: dirname(script),
			target: 'browser',
			format: 'esm',
			minify: true,
			sourcemap: 'external',
			define: metaEnv(),
			// A string names only the entry; a file the worker imports would land
			// at the root of `dist/`.
			naming: {
				entry: 'assets/[name]-[hash].[ext]',
				chunk: 'assets/[name]-[hash].[ext]',
				asset: 'assets/[name]-[hash].[ext]',
			},
			plugins: [viteEquivalents({ mode: 'build' })],
		})
		if (!result.success) {
			for (const log of result.logs) console.error(String(log.message))
			process.exit(1)
		}
		const entry = result.outputs.find((output) => output.kind === 'entry-point')
		if (!entry) throw new Error(`No output for the worker ${script}`)
		urls.set(script, `/assets/${basename(entry.path)}`)
		console.log(`[build] worker ${basename(script)}: ${basename(entry.path)}`)
	}
	return urls
}

/** Deletes the stylesheets that no page and no script of the build names. */
function removeUnusedStylesheets(): void {
	const files = new Map(
		filesUnder(dist)
			.filter((file) => /\.(html|js|css)$/.test(file))
			.map((file) => [file, readFileSync(file, 'utf8')]),
	)
	const unused = unusedStylesheets(files)
	for (const file of unused) rmSync(file)
	console.log(`[build] deleted ${unused.length} stylesheets nothing loads`)
}

/**
 * Names this build in the fan app's entry page, the one a service worker
 * serves: the page asks for `/config.json` under that name, so it never reads
 * the config the worker kept for another build (`loadAppConfig`). The name is
 * in the page and its offline copy alone, so no script changes with it. It runs before
 * `writeOfflinePage`, whose copy of the page has to name the build too.
 */
function nameBuild(): void {
	const page = join(dist, 'index.html')
	writeFileSync(
		page,
		withBuildId(readFileSync(page, 'utf8'), crypto.randomUUID()),
	)
}

/**
 * Moves the classic scripts under `assets/`, named by their content, and points
 * the entry pages at them. After the source maps, whose injection would change
 * the content a name was taken from.
 */
function nameClassicScripts(): void {
	for (const script of CLASSIC_SCRIPTS) {
		const source = readFileSync(join(dist, script))
		const file = `assets/${contentName(script, source)}`
		writeFileSync(join(dist, file), source)
		rmSync(join(dist, script))
		let pages = 0
		for (const { name } of apps) {
			const page = join(dist, `${name}.html`)
			const html = readFileSync(page, 'utf8')
			const named = html.replaceAll(`src="/${script}"`, `src="/${file}"`)
			if (named === html) continue
			writeFileSync(page, named)
			pages++
		}
		if (pages === 0) throw new Error(`No entry page loads ${script}`)
	}
}

/** Has the fan app's page preload the chunks of the screen it is opened on. */
function preloadRoutes(): void {
	const page = join(dist, 'index.html')
	const html = readFileSync(page, 'utf8')
	const entry = html.match(/<script type="module"[^>]* src="\/assets\/([^"]+)"/)
	if (!entry) throw new Error('The entry page names no module script')
	const assets = join(dist, 'assets')
	const chunks = new Map(
		readdirSync(assets)
			.filter((name) => name.endsWith('.js'))
			.map((name) => [name, readFileSync(join(assets, name), 'utf8')]),
	)
	writeFileSync(
		page,
		withRoutePreloads(
			html,
			ROUTE_SPECS,
			ROOT_SCREEN,
			routeChunks(ROUTE_SPECS, chunks, entry[1]),
		),
	)
}

/** Writes the fan app's offline page and returns its URL. */
function writeOfflinePage(): string {
	const page = offlinePage(readFileSync(join(dist, 'index.html'), 'utf8'))
	const file = `assets/${contentName('offline.html', page)}`
	writeFileSync(join(dist, file), page)
	return `/${file}`
}

/**
 * Uploads the source maps to PostHog Error Tracking and deletes them when the
 * image build mounts the key (OpenSpec `capture-client-errors`, design D7), and
 * deletes them at once otherwise. The commit SHA names the release, which keeps
 * the bundle env-agnostic; returns the release's ID, which goes into the entry
 * page and into no built file, whose name must hold the same content in every
 * release (`posthog-sourcemaps.lib.ts`). A failed upload fails the build. It
 * runs before the precache manifest, since the chunk IDs change the files'
 * content.
 */
async function handleSourceMaps(): Promise<string | undefined> {
	const key = process.env.POSTHOG_SOURCEMAP_API_KEY
	const assets = join(dist, 'assets')
	const id = key ? await sendSourceMaps(assets, key) : undefined
	// Whatever hog left: the maps themselves (all of them, without a key) and the
	// `sourceMappingURL` comment, which Vite's hidden maps never wrote.
	for (const file of filesUnder(assets)) {
		if (file.endsWith('.map')) rmSync(file)
		else if (file.endsWith('.js')) {
			const code = readFileSync(file, 'utf8')
			const stripped = stripSourceMapReference(code)
			if (stripped !== code) writeFileSync(file, stripped)
		}
	}
	const named = filesWithReleaseId(
		new Map(
			filesUnder(assets)
				.filter((file) => file.endsWith('.js'))
				.map((file) => [file, readFileSync(file, 'utf8')]),
		),
	)
	if (named.length > 0) {
		console.error(`[build] built files hold a release ID: ${named.join(', ')}`)
		process.exit(1)
	}
	return id
}

async function sendSourceMaps(
	assets: string,
	key: string,
): Promise<string | undefined> {
	// The key goes through the environment, never an argument.
	const hog = {
		bin: join(root, 'node_modules/.bin/hog'),
		env: {
			...process.env,
			HOG_PERSONAL_API_KEY: key,
			HOG_PROJECT_ID: '190464',
			HOG_HOST: 'https://eu.posthog.com',
		},
	}
	const id = await injectChunkIds(hog, assets, process.env.GIT_SHA || undefined)
	await uploadSourceMaps(hog, assets)
	return id
}

/**
 * Builds `src/sw.ts` to `dist/sw.js` and injects the precache manifest into it,
 * scoped to the fan entry: the admin and organizer entries ship no service
 * worker and must never enter its precache (OpenSpec `add-admin-console`,
 * design "Risks"). Their chunks are under `assets/admin/` and
 * `assets/organizer/`, and each entry's chunk is named for the app, so a few
 * globs leave both graphs out. Only files under `assets/` are listed: their
 * names change with their content, so a worker installed while two releases
 * answer side by side still stores its own release's files.
 */
async function buildServiceWorker(offline: string): Promise<void> {
	const result = await Bun.build({
		entrypoints: [join(root, 'src/sw.ts')],
		outdir: stage,
		naming: 'sw.js',
		target: 'browser',
		format: 'iife',
		minify: true,
		define: { ...metaEnv(), __OFFLINE_PAGE__: JSON.stringify(offline) },
	})
	if (!result.success) {
		for (const log of result.logs) console.error(String(log.message))
		process.exit(1)
	}
	// Imported here, not at the top: with `workbox-build` loaded first, the
	// `Bun.build` of the organizer entry never returned (Bun 1.5.0).
	const { injectManifest } = await import('workbox-build')
	const { count, size, warnings } = await injectManifest({
		swSrc: join(stage, 'sw.js'),
		swDest: join(dist, 'sw.js'),
		globDirectory: dist,
		// The fonts too: a virtual ticket keeps its design's typefaces without a
		// connection. Every supported browser reads WOFF2, so the `.woff` copies
		// the stylesheets also name stay out. The WebP files are the patterns of
		// Discovery's rippling light, which the screen would lack offline. The
		// brand typeface stays out: 2.5 MB, and its texts are readable without it.
		globPatterns: ['assets/**/*.{js,css,html,woff2,webp}'],
		globIgnores: [
			'assets/admin/**',
			'assets/admin-*.js',
			'assets/admin-*.css',
			'assets/organizer/**',
			'assets/organizer-*.js',
			'assets/organizer-*.css',
			'assets/makapop-*.woff2',
		],
	})
	for (const warning of warnings) console.warn(`[build] ${warning}`)
	console.log(`[build] sw.js: ${count} precached files, ${size} bytes`)
}

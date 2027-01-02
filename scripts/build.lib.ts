import { createHash } from 'node:crypto'
import { basename, dirname, extname, join, resolve } from 'node:path'

import { chunkImports } from './chunk-imports.lib.ts'

/**
 * The classic scripts that the entry pages load before their module script: the
 * start guard, which the build writes (`start-guard.lib.ts`), and
 * `public/config-prefetch.js`. The build puts them under `assets/` with their
 * content in their name (OpenSpec change keep-every-release-loadable, design
 * D5).
 */
export const CLASSIC_SCRIPTS = ['start-guard.js', 'config-prefetch.js'] as const

/**
 * `<name>-<hash>.<ext>`: a name that changes with the content, as a chunk's
 * does, so that a web server of any release, or the asset store, answers it
 * with the same file.
 */
export function contentName(
	name: string,
	content: string | Uint8Array,
): string {
	const hash = createHash('sha256').update(content).digest('hex').slice(0, 8)
	const extension = extname(name)
	return `${basename(name, extension)}-${hash}${extension}`
}

/**
 * The page the service worker answers an offline navigation with: the entry
 * page without the comments the web server fills in (`Caddyfile` templates), so
 * that its server and the asset store hold the same content.
 */
export function offlinePage(html: string): string {
	return html.replace(/^[ \t]*<!--\{\{[\s\S]*?\}\}-->\n/gm, '')
}

/**
 * `new URL('./x-worker.ts', import.meta.url)`: how the app names a worker script,
 * which Vite bundles into its own file. Bun leaves the expression as it is, so
 * the browser would ask for the `.ts` source. The build bundles each such file
 * as an entry of its own and rewrites the expression to the file it wrote.
 */
const WORKER_URL =
	/new URL\(\s*(['"])(\.{1,2}\/[^'"]+\.ts)\1\s*,\s*import\.meta\.url\s*\)/g

/** The worker scripts `code` names, as absolute paths. */
export function workerScripts(code: string, importerDir: string): string[] {
	return [...code.matchAll(WORKER_URL)].map((match) =>
		resolve(importerDir, match[2]),
	)
}

/** `code` with each worker script named by the public URL `urlOf` gives. */
export function rewriteWorkerUrls(
	code: string,
	importerDir: string,
	urlOf: (script: string) => string,
): string {
	return code.replace(
		WORKER_URL,
		(_match, _quote, path: string) =>
			`new URL(${JSON.stringify(urlOf(resolve(importerDir, path)))}, location.origin)`,
	)
}

/** The apps whose sources the fan app must never download. */
const OTHER_APPS = ['admin', 'organizer']

/**
 * The first admin or organizer source a source map lists, if any. Bun
 * reports no modules per chunk, so the build reads the maps;
 * `verify:bundle-isolation` cannot make it (it walks the page's imports).
 */
export function leakedSource(
	root: string,
	mapFile: string,
	sources: readonly string[],
): string | undefined {
	return sources
		.map((source) => resolve(dirname(mapFile), source))
		.find((source) =>
			OTHER_APPS.some((app) => source.startsWith(`${join(root, app)}/`)),
		)
}

/**
 * The code without its `//# sourceMappingURL=` comment. The comment is a line
 * of its own (hog adds a `//# chunkId=` line after it), so only a line that
 * starts with it counts: the same text inside a string or another comment stays.
 */
export function stripSourceMapReference(code: string): string {
	return code.replace(/^\/\/# sourceMappingURL=[^\n]*\n?/gm, '')
}

/**
 * `import d0 from "./x.css"` (a shadow-DOM component's styles, which Aurelia's
 * conventions hand to `shadowCSS`) becomes `./x.css?inline`: the Aurelia Vite
 * plugin gets the stylesheet as a string, and Bun would otherwise bundle it as a
 * page stylesheet and give the import nothing. A bare `import "./x.css"`
 * (light DOM) stays a stylesheet.
 */
export function inlineDefaultCssImports(code: string): string {
	return code.replace(
		/^(\s*import\s+[\w$]+\s+from\s+["'][^"']+\.css)(["'])/gm,
		'$1?inline$2',
	)
}

/**
 * Fonts and images a stylesheet names stay files of their own. Bun embeds a
 * file under 128 KiB that a `url()` names into the stylesheet as base64
 * (`add_url_for_css` in Bun 1.5.0, not configurable), so every fan downloaded
 * the virtual ticket's fonts, 840 kB with brotli, before the first screen
 * (v1.206.6 to v1.210.2). Discovery's water patterns are the same case: as
 * files they are fetched by the screen that draws them. The `copy` loader never
 * embeds (https://bun.com/docs/bundler/loaders#copy).
 */
export const FILE_LOADERS = {
	'.woff2': 'copy',
	'.woff': 'copy',
	'.webp': 'copy',
} as const

/**
 * The stylesheets no page and no script names. Bun puts the CSS of everything
 * an entry reaches, `import()` included, into the stylesheet its HTML links,
 * because it loads no CSS at run time (`findImportedCSSFilesInJSOrder` in Bun
 * 1.5.0). It still writes a stylesheet for each dynamically imported chunk,
 * which holds the same rules again and which nothing loads, except the service
 * worker's precache. `files` maps each file's name to its text.
 */
export function unusedStylesheets(
	files: ReadonlyMap<string, string>,
): string[] {
	const loaders = [...files]
		.filter(([name]) => /\.(html|js)$/.test(name))
		.map(([, text]) => text)
	return [...files.keys()].filter(
		(name) =>
			name.endsWith('.css') &&
			!loaders.some((text) => text.includes(basename(name))),
	)
}

/**
 * The entry page naming its build, first in the head: before the script that
 * reads the name (`public/config-prefetch.js`).
 */
export function withBuildId(html: string, id: string): string {
	const named = html.replace(
		/<head[^>]*>/,
		(head) => `${head}<meta name="app-build" content="${id}">`,
	)
	if (named === html) throw new Error('The entry page has no <head>')
	return named
}

/**
 * A routed screen: its name, its address pattern and the RPC clients it calls
 * while it opens (`ROUTE_SPECS`).
 */
type Routes = Readonly<
	Record<
		string,
		{ readonly path: string; readonly rpcClients?: readonly string[] }
	>
>

/** `concerts/:id/checkout` as a regular expression of a request path. */
function addressPattern(path: string): string {
	return `^/${path.replace(/:\w+/g, '[^/]+')}/?$`
}

/**
 * The chunks each screen needs besides the entry's own: its route module,
 * the RPC clients it calls while it opens, and what those import statically.
 * `chunks` maps a script's name under `assets/`
 * to its code, and `entry` names the script the page starts.
 */
export function routeChunks(
	routes: Routes,
	chunks: ReadonlyMap<string, string>,
	entry: string,
): Map<string, string[]> {
	const reach = (from: string): Set<string> => {
		const found = new Set([from])
		for (const name of found) {
			const code = chunks.get(name)
			if (code === undefined) throw new Error(`The build has no ${name}`)
			for (const file of chunkImports(code, `assets/${name}`).statics) {
				found.add(file.replace(/^assets\//, ''))
			}
		}
		return found
	}
	const chunkOf = (module: string): string => {
		const named = new RegExp(`^${module}-\\w+\\.js$`)
		const own = [...chunks.keys()].filter((name) => named.test(name))
		if (own.length !== 1) throw new Error(`${own.length} chunks for ${module}`)
		return own[0]
	}
	const started = reach(entry)
	return new Map(
		Object.entries(routes).map(([route, { rpcClients = [] }]) => {
			const modules = [
				`${basename(route)}-route`,
				...rpcClients.map((client) => `${client}-client`),
			]
			const needed = new Set(
				modules.flatMap((module) => [...reach(chunkOf(module))]),
			)
			return [route, [...needed.difference(started)]]
		}),
	)
}

/**
 * The entry page with a module preload for each chunk of the screen it is
 * opened on. The entry script imports a screen's module only once the router
 * runs, so without these a first visit waits a round trip more, after the
 * entry has loaded and started. The web server picks the lines by the request
 * path (`Caddyfile` templates); no other screen's file is named (spec
 * page-delivery, "The app starts with the files of the opened screen only").
 * They come last in the head, after the entry script. The root address (`/`)
 * leads to the screen `root`.
 */
export function withRoutePreloads(
	html: string,
	routes: Routes,
	root: string,
	chunks: ReadonlyMap<string, readonly string[]>,
): string {
	const lines = Object.entries(routes).flatMap(([route, { path }]) => [
		`<!--{{if regexMatch \`${addressPattern(path)}${route === root ? '|^/$' : ''}\` .OriginalReq.URL.Path}}-->`,
		...(chunks.get(route) ?? []).map(
			(name) =>
				`<!--{{\`<link rel="modulepreload" crossorigin href="/assets/${name}">\`}}-->`,
		),
		'<!--{{end}}-->',
	])
	const named = html.replace('</head>', () => `\n${lines.join('\n')}\n</head>`)
	if (named === html) throw new Error('The entry page has no </head>')
	return named
}

/**
 * The page the web server answers at `path`, as far as the preloads of
 * `withRoutePreloads` go, for a server that fills in no templates
 * (`measure-cold-load.ts`).
 */
export function pageWithPreloads(page: string, path: string): string {
	return page.replace(
		/<!--{{if regexMatch `([^`]+)` [^\n]*}}-->\n([^]*?)<!--{{end}}-->/g,
		(_, address: string, lines: string) =>
			new RegExp(address).test(path)
				? lines.replace(/<!--{{`(.*)`}}-->/g, '$1')
				: '',
	)
}

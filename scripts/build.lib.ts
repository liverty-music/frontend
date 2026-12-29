import { createHash } from 'node:crypto'
import { basename, dirname, extname, join, resolve } from 'node:path'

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

import { dirname, join, resolve } from 'node:path'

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
 * The first admin or organizer source a source map lists, if any. It is the
 * check `scripts/vite-plugin-app-isolation.ts` makes from Rollup's module IDs;
 * Bun reports no modules per chunk, so the build reads the maps, and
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

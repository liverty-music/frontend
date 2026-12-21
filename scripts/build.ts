/**
 * The production build with `Bun.build`, the counterpart of `vite build` for
 * `index.html`, `admin.html` and `organizer.html` (`bun run build:bun`; OpenSpec
 * change `adopt-bun-in-frontend-toolchain`, tasks 4.2 to 4.4). It writes `dist/`
 * in the shape the verifiers expect:
 *   - one build per entry, so each app's chunks stay in its own directory:
 *     `assets/` for the fan app, `assets/admin/` and `assets/organizer/` for
 *     the consoles. An app's code appears only in the chunks of its own build,
 *     which is what the fan service worker's precache and
 *     `verify:bundle-isolation` rely on (`vite.config.ts` reaches the same
 *     result by naming the chunks that hold admin or organizer modules);
 *   - `public/` copied as it is, and the references to it in the entry HTML kept
 *     as written (`/manifest.webmanifest`).
 *
 * Bun 1.5.0 resolves the root-absolute URLs of an entry HTML against the file
 * system (`Could not resolve: "/favicon.ico"`), and a plugin's `onResolve` does
 * not see them. So each entry is staged in `.bun-build/` first: references to
 * files of `public/` become `https://public.invalid/<file>`, which Bun leaves
 * alone like any other absolute URL, and the build output turns them back;
 * `/src/main.ts` becomes the relative path to the source.
 */
import {
	cpSync,
	existsSync,
	mkdirSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from 'node:fs'
import { join, resolve } from 'node:path'
import { viteEquivalents } from './bun-plugins'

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
			if (existsSync(join(root, 'public', path))) {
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

rmSync(dist, { recursive: true, force: true })
rmSync(stage, { recursive: true, force: true })
mkdirSync(stage, { recursive: true })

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
		plugins: [viteEquivalents({ stylesheets: 'bundle' })],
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
	console.log(`[build] ${name}: ${result.outputs.length} files`)
}

cpSync(join(root, 'public'), dist, { recursive: true })
rmSync(stage, { recursive: true, force: true })

import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import aurelia from '@aurelia/vite-plugin'
import { defineConfig, type Plugin } from 'vite'

import { contentName } from './scripts/build.lib'

/**
 * Build of the reception app, served on its own origin (`reception.<domain>`)
 * by the `reception-web` image (Dockerfile.reception). See OpenSpec change
 * `isolate-venue-reception`, design D4.
 *
 * It is a separate build, not an input of the main `vite.config.ts`: its only
 * input is `reception.html` and its output directory is `dist-reception/`, so
 * the output holds only what the reception screen reaches (plus the shared/
 * modules it imports from source). `bun run verify:reception-bundle` checks
 * after the build that no OIDC client or console code got in, and reports the
 * output size.
 */

const fromRoot = (path: string): string =>
	fileURLToPath(new URL(path, import.meta.url))

/**
 * The site icons of the consumer `public/` that `reception.html` names.
 * (`favicon.ico` is not listed: Vite bundles it from the repository root.)
 * `start-guard.js` stays at the root for one release, for the pages of the
 * release before keep-every-release-loadable (the change's tasks.md 2.7a).
 */
const SHARED_PUBLIC_FILES = [
	'favicon-96x96.png',
	'apple-touch-icon.png',
	'start-guard.js',
]

/**
 * The classic script that reports an entry script that cannot be loaded, under
 * `assets/` with its content in its name, as in the other apps.
 */
const START_GUARD = readFileSync(fromRoot('./public/start-guard.js'))
const START_GUARD_FILE = `assets/${contentName('start-guard.js', START_GUARD)}`

/**
 * Copies `SHARED_PUBLIC_FILES` and the start guard from the consumer `public/`
 * into the output. The reception `publicDir` holds only its own `config.json`,
 * so the rest of the consumer public files (manifest, consumer config) never
 * reach this origin.
 */
function sharedPublicFiles(): Plugin {
	return {
		name: 'reception-shared-public-files',
		apply: 'build',
		generateBundle() {
			for (const fileName of SHARED_PUBLIC_FILES) {
				this.emitFile({
					type: 'asset',
					fileName,
					source: readFileSync(fromRoot(`./public/${fileName}`)),
				})
			}
			this.emitFile({
				type: 'asset',
				fileName: START_GUARD_FILE,
				source: START_GUARD,
			})
		},
		transformIndexHtml: {
			order: 'post',
			handler: (html) =>
				html.replace('src="/start-guard.js"', `src="/${START_GUARD_FILE}"`),
		},
	}
}

export default defineConfig({
	// The bundled `config.json` is the prod reception config; each environment's
	// pod mounts its own over it at the same path.
	publicDir: fromRoot('./reception/public'),
	build: {
		outDir: fromRoot('./dist-reception'),
		emptyOutDir: true,
		rollupOptions: {
			input: {
				reception: fromRoot('./reception.html'),
			},
		},
	},
	// The QR decoder's ZXing WebAssembly runs in a module Web Worker.
	worker: {
		format: 'es',
	},
	esbuild: {
		target: 'es2022',
	},
	resolve: {
		conditions: ['browser', 'import', 'module', 'default'],
	},
	plugins: [
		aurelia({
			// Same rule as the main build (see vite.config.ts).
			useDev: process.env.NODE_ENV !== 'production',
			include: ['reception/**/*.{ts,js,html}', 'shared/**/*.{ts,js,html}'],
		}),
		sharedPublicFiles(),
	],
})

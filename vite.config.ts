import { fileURLToPath } from 'node:url'
import aurelia from '@aurelia/vite-plugin'
import posthog from '@posthog/rollup-plugin'
import { defineConfig, loadEnv } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'
import { appIsolation } from './scripts/vite-plugin-app-isolation'
import { csp } from './scripts/vite-plugin-csp'
import { ossLicenses } from './scripts/vite-plugin-oss-licenses'
import { validateDescriptorStub } from './scripts/vite-plugin-validate-descriptor'
import { zoneNames } from './scripts/vite-plugin-zone-names'

// Where the dev server proxies `/liverty_music` RPC calls. Defaults to the dev
// cloud backend; override in a gitignored `.env.local` with
// `VITE_DEV_API_TARGET=http://localhost:8080` to hit a local backend. Loaded at
// top level (not via the callback config form) so `vitest.config.ts` can still
// `mergeConfig` this as a plain object.
const env = loadEnv(
	process.env.NODE_ENV ?? 'development',
	process.cwd(),
	'VITE_',
)
const devApiTarget =
	env.VITE_DEV_API_TARGET || 'https://api.dev.liverty-music.app'

// Build-time selection of the plain-date engine. `date-impl` (native `Date`)
// is the production default and the only engine bundled; `temporal-impl` is
// opt-in via `VITE_DATE_ENGINE=temporal` for the differential-equivalence build
// only, until TC39 Temporal is Baseline. Resolving via `resolve.alias` (not a
// runtime branch) keeps the unselected engine out of the module graph entirely,
// so the production bundle stays at +0 KB. See OpenSpec
// `introduce-swappable-plain-date-lib`, design D2.
const plainDateEngine =
	env.VITE_DATE_ENGINE === 'temporal' ? 'temporal-impl' : 'date-impl'
const plainDateEnginePath = fileURLToPath(
	new URL(`./src/lib/plain-date/${plainDateEngine}.ts`, import.meta.url),
)

// Source maps for PostHog Error Tracking, uploaded only by the image build,
// which mounts the key (OpenSpec `capture-client-errors`, design D7). Local
// and PR builds have no key and are unchanged. The maps are emitted hidden and
// deleted after upload, so the served image contains none; the commit SHA
// names the release, which keeps the bundle env-agnostic. A failed upload
// fails the build.
const posthogSourcemapApiKey = process.env.POSTHOG_SOURCEMAP_API_KEY
const posthogSourcemaps = posthogSourcemapApiKey
	? [
			posthog({
				personalApiKey: posthogSourcemapApiKey,
				host: 'https://eu.posthog.com',
				projectId: '190464',
				sourcemaps: {
					releaseName: 'liverty-music-frontend',
					releaseVersion: process.env.GIT_SHA,
					deleteAfterUpload: true,
				},
			}),
		]
	: []

/** The Aurelia packages the apps load, kept to one copy (see `optimizeDeps`). */
const aureliaRuntimePackages = [
	'aurelia',
	'@aurelia/expression-parser',
	'@aurelia/fetch-client',
	'@aurelia/i18n',
	'@aurelia/kernel',
	'@aurelia/metadata',
	'@aurelia/platform',
	'@aurelia/platform-browser',
	'@aurelia/route-recognizer',
	'@aurelia/router',
	'@aurelia/runtime',
	'@aurelia/runtime-html',
	'@aurelia/template-compiler',
]

export default defineConfig({
	server: {
		// Default-open targets the consumer entry (index.html). The admin entry
		// is reachable at /admin.html on the same dev server.
		open: process.env.CI ? false : '/index.html',
		port: 9000,
		strictPort: true,
		proxy: {
			'/liverty_music': {
				target: devApiTarget,
				changeOrigin: true,
				secure: devApiTarget.startsWith('https'),
			},
		},
	},
	build: {
		rollupOptions: {
			// Three HTML entry points → three independent Rollup chunk graphs. The
			// consumer (`main`) graph never references admin- or organizer-only
			// modules, so the fan-facing bundle does not grow (design D2; verified
			// post-build by scripts/verify-bundle-isolation.ts). A single
			// `bun run build` emits all entries into dist/.
			input: {
				main: fileURLToPath(new URL('./index.html', import.meta.url)),
				admin: fileURLToPath(new URL('./admin.html', import.meta.url)),
				organizer: fileURLToPath(new URL('./organizer.html', import.meta.url)),
			},
			output: {
				// Route admin- / organizer-EXCLUSIVE chunks/assets into
				// `assets/admin/` and `assets/organizer/` so the consumer SW precache
				// (and any name-based tooling) can exclude each whole graph with a
				// single glob. Chunks shared by MULTIPLE entries (e.g. the OIDC
				// AuthService / config loader from shared/) stay in `assets/` — the
				// consumer already loads them, so they belong in its precache.
				chunkFileNames: (chunkInfo) => {
					const ids = (chunkInfo.moduleIds ?? []).map((id) =>
						id.replace(/\\/g, '/'),
					)
					const holds = (root: string) =>
						ids.some((id) => id.includes(`/${root}/`))
					// A chunk holding ANY admin or organizer module is that app's: the
					// consumer never imports their code (lint:boundaries), and Rollup
					// groups modules by the entries that load them, so the generated
					// schemas and shared/ modules in such a chunk are loaded by that
					// app alone.
					if (holds('admin')) return 'assets/admin/[name]-[hash].js'
					if (holds('organizer')) return 'assets/organizer/[name]-[hash].js'
					return 'assets/[name]-[hash].js'
				},
				assetFileNames: (assetInfo) => {
					const src = (assetInfo.originalFileNames ?? [])
						.join('|')
						.replace(/\\/g, '/')
					if (/(^|\/)admin\//.test(src)) {
						return 'assets/admin/[name]-[hash][extname]'
					}
					if (/(^|\/)organizer\//.test(src)) {
						return 'assets/organizer/[name]-[hash][extname]'
					}
					return 'assets/[name]-[hash][extname]'
				},
			},
		},
	},
	esbuild: {
		target: 'es2024',
	},
	resolve: {
		conditions: ['browser', 'import', 'module', 'default'],
		alias: {
			'plain-date-engine': plainDateEnginePath,
		},
		dedupe: aureliaRuntimePackages,
	},
	// One copy of the Aurelia runtime on the dev server. The dependency
	// pre-bundler resolves `aurelia`'s own `@aurelia/runtime-html` import to the
	// production build, while compiled templates import the development build
	// (`useDev` below), so the dev server ran two copies with two sets of DI
	// keys: a shadow-DOM component's `shadowCSS` styles were registered under
	// one copy's key and looked up under the other's, and never applied.
	// Serving the runtime unbundled sends every import through the Aurelia
	// plugin, as `@aurelia/storybook` does for Storybook.
	optimizeDeps: {
		exclude: aureliaRuntimePackages,
	},
	plugins: [
		validateDescriptorStub(),
		aurelia({
			// The development build of Aurelia (its checks and readable messages)
			// everywhere except a production `vite build`, which sets NODE_ENV.
			// Not the plugin's default: it reads `mode` from the user config,
			// which is unset unless `--mode` is passed, so it always chose the
			// development build and shipped it to production.
			useDev: process.env.NODE_ENV !== 'production',
			// The plugin defaults to `src/**/*.{ts,js,html}`. Extend it so the
			// admin and organizer entries' components (under `admin/` /
			// `organizer/`) and any shared components (under `shared/`) also get
			// convention pairing + template compilation; without this, their
			// `.html`/`.css` are never compiled into their chunks and the views
			// render empty. `reception/` is listed only for the unit tests, which
			// merge this config: the reception app is built by
			// `vite.reception.config.ts`, and no entry of this build imports it
			// (lint:boundaries).
			include: [
				'src/**/*.{ts,js,html}',
				'admin/**/*.{ts,js,html}',
				'organizer/**/*.{ts,js,html}',
				'reception/**/*.{ts,js,html}',
				'shared/**/*.{ts,js,html}',
			],
		}),
		csp(),
		zoneNames(),
		appIsolation(),
		ossLicenses(),
		VitePWA({
			registerType: 'prompt',
			strategies: 'injectManifest',
			srcDir: 'src',
			filename: 'sw.ts',
			injectManifest: {
				// The SW build follows `build.sourcemap` by default, which the
				// PostHog plugin sets to `hidden`; its map is outside the plugin's
				// delete-after-upload and the SW sends no error reports, so it would
				// only ship a stray `sw.js.map`.
				sourcemap: false,
				// Scope the precache manifest to the consumer entry. The admin and
				// organizer entries ship NO service worker and must never enter the
				// consumer SW precache (design "Risks" — PWA over-precaching). All
				// admin/organizer-exclusive output lands in `assets/admin/` /
				// `assets/organizer/` (see the rollupOptions.output filename
				// functions above) plus each entry HTML and its `admin-*` /
				// `organizer-*` entry chunk, so a single glob set excludes both
				// graphs. Shared chunks the consumer also loads stay in `assets/` and
				// remain precached, as intended.
				globIgnores: [
					'**/admin.html',
					'**/admin/**',
					'assets/admin-*.js',
					'assets/admin-*.css',
					'**/organizer.html',
					'**/organizer/**',
					'assets/organizer-*.js',
					'assets/organizer-*.css',
				],
			},
			manifest: false, // Use public/manifest.json directly
			devOptions: {
				enabled: false,
			},
		}),
		...posthogSourcemaps,
	],
})

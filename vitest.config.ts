import { readFileSync } from 'node:fs'
import { availableParallelism } from 'node:os'
import { fileURLToPath } from 'node:url'

import aurelia from '@aurelia/vite-plugin'
import { storybookTest } from '@storybook/addon-vitest/vitest-plugin'
import { playwright } from '@vitest/browser-playwright'
import {
	configDefaults,
	defineConfig,
	defineProject,
	mergeConfig,
} from 'vitest/config'

import {
	parkPointer,
	pressAndHold,
	releasePointer,
	setSafeArea,
	swipeSideways,
	swipeVertically,
} from './.storybook/pointer-commands'
import { ossLicenses } from './scripts/vite-plugin-oss-licenses'
import { zoneNames } from './scripts/vite-plugin-zone-names'
import viteConfig from './vite.config'

// The unit specs run as two projects with one setup. `unit` carries the
// previous single-config jsdom setup verbatim; `unit-node` runs the specs that
// need no DOM (listed in `test/node-environment-specs.json`, which
// `scripts/classify-node-specs.mjs` regenerates) in a Node environment, where
// no jsdom window has to be built per file. A spec that is not listed runs in
// jsdom, so a new spec needs nothing from its author.
//
// Both merge the app `vite.config.ts` so component `.ts`/`.html` pairs compile
// via the Aurelia plugin and the `plain-date-engine` alias resolves. The
// `storybook` browser project (added later) deliberately does NOT merge this
// config — it composes Storybook's own Vite config via `storybookTest` (D6).
//
// The classifier sets `CLASSIFY_NODE_SPECS=1` to run every unit spec in Node
// and see which ones pass.
const classifyingNodeSpecs = process.env.CLASSIFY_NODE_SPECS === '1'
const nodeSpecs: string[] = classifyingNodeSpecs
	? []
	: JSON.parse(
			readFileSync(
				fileURLToPath(
					new URL('./test/node-environment-specs.json', import.meta.url),
				),
				'utf8',
			),
		)

const unitProjectFor = ({
	name,
	environment,
	include,
	exclude,
}: {
	name: string
	environment: 'jsdom' | 'node'
	include?: string[]
	exclude: string[]
}) =>
	mergeConfig(
		viteConfig,
		defineProject({
			test: {
				name,
				environment,
				...(include ? { include } : {}),
				// scripts/ tests run in the `scripts` project because they import
				// `node:fs` / `node:os` directly and need no SPA build plugin.
				// `.claude/**`: Claude Code worktrees live under .claude/worktrees/ in
				// the main checkout (gitignored), each a full copy of the repo. The
				// default include matched their specs too, so a run from the main
				// checkout ran every spec once per worktree (28 copies; a full run
				// did not finish in 51 minutes on 2026-11-21).
				exclude: [
					...configDefaults.exclude,
					'.claude/**',
					'e2e/**',
					'scripts/**',
					'test/**/*.node.spec.ts',
					// Drawn in a real browser by the `browser` project.
					'**/*.browser.spec.ts',
					'stylelint-plugin-cube-css/test/**/*.node.spec.js',
					...exclude,
				],
				root: fileURLToPath(new URL('./', import.meta.url)),
				setupFiles: ['./test/setup.ts'],
				// Above the 20 s deadline test/setup.ts gives `vi.waitFor`, so a wait on a
				// cold chunk reports its own unmet condition before the test times out.
				testTimeout: 30_000,
				hookTimeout: 30_000,
				// Stylesheets stay stubbed, except when a test imports one with `?raw`
				// to read its source (test/shared/m3-sys-tokens.spec.ts).
				css: { include: [/\.css\?raw$/] },
			},
		}),
	)

const unitProject = unitProjectFor({
	name: 'unit',
	environment: classifyingNodeSpecs ? 'node' : 'jsdom',
	exclude: nodeSpecs,
})

const unitNodeProject = unitProjectFor({
	name: 'unit-node',
	environment: 'node',
	// An empty `include` would fall back to Vitest's default and run everything.
	include: nodeSpecs.length > 0 ? nodeSpecs : ['test/.none'],
	exclude: [],
})

// The `scripts` project runs the Node-API script tests. It deliberately does
// NOT merge the app `vite.config.ts`: those tests import `node:fs` / `node:os`
// directly and need none of the SPA build's plugins. As a bare project
// (no plugins) `node:*` resolves to the real Node modules, so the previously standalone `vitest.scripts.config.ts` folds
// in cleanly here (OQ1 resolved: fold in).
const scriptsProject = defineProject({
	test: {
		name: 'scripts',
		environment: 'node',
		// `*.node.spec.ts` under test/ need real Node APIs too (e.g. a child
		// process with another time zone).
		include: [
			'scripts/**/*.spec.ts',
			'test/**/*.node.spec.ts',
			'stylelint-plugin-cube-css/test/**/*.node.spec.js',
		],
		root: fileURLToPath(new URL('./', import.meta.url)),
		// As in the unit projects: a spec that starts a Vite server passed 5 s,
		// Vitest's default, on a loaded machine.
		testTimeout: 30_000,
	},
})

// The `storybook` project runs CSF stories as component tests in real Chromium
// via `@storybook/addon-vitest`. It deliberately does NOT `extends` the app
// `vite.config.ts` (D6 / Risk R2): that config is the dev server's (its CSP). Instead
// we add ONLY the `virtual:zone-names` and `virtual:oss-licenses` modules the
// app code imports and the Aurelia plugin so component `.ts`/`.html` pairs get
// their convention transform (without it, stories fail with AUR0760 "No
// element definition found") — `storybookTest` does not add an Aurelia transform of its own, so
// there is no double-compile. The `include` mirrors the app plugin so
// components under every entry's source root resolve.
//
// The same setup builds a second project, `storybook-reduced-motion`, that runs
// only stories tagged `reduced-motion` in a browser context whose
// `prefers-reduced-motion` is `reduce`. Such a story asserts the motion that
// matches the context it runs in, so it is checked once with and once without
// the preference. Each project also passes the preference it emulates as the
// `reducedMotion` global, so a context that silently fails to emulate it fails
// the story instead of passing on the other branch. A third project,
// `storybook-more-contrast`, does the same for stories tagged `more-contrast`
// with `prefers-contrast: more` and the `moreContrast` global. A fourth,
// `storybook-ja`, runs every story with the document in Japanese (the
// `language` global, `.storybook/story-language.ts`), so each one is checked
// for text cut off on the medium line height Japanese takes; it takes no
// screenshots except for the stories tagged `japanese`, and skips the stories
// tagged `latin-metrics`, which assert the pixel sizes of Latin text.
const storybookProjectFor = ({
	name,
	tags,
	reducedMotion,
	moreContrast = false,
	language,
}: {
	name: string
	tags?: { include?: string[]; exclude?: string[] }
	reducedMotion: boolean
	moreContrast?: boolean
	language?: string
}) => ({
	plugins: [
		zoneNames(),
		ossLicenses(),
		aurelia({
			useDev: true,
			include: [
				'src/**/*.{ts,js,html}',
				'admin/**/*.{ts,js,html}',
				'organizer/**/*.{ts,js,html}',
				'reception/**/*.{ts,js,html}',
				'shared/**/*.{ts,js,html}',
			],
		}),
		storybookTest({
			configDir: fileURLToPath(new URL('./.storybook', import.meta.url)),
			...(tags ? { tags } : {}),
			// Tells a story which motion preference this project means to emulate,
			// so a story can fail when the browser context does not match it.
			initialGlobals: {
				reducedMotion,
				moreContrast,
				...(language ? { language } : {}),
			},
		}),
	],
	resolve: {
		// Mirror the app's build-time plain-date engine selection so any storied
		// component that imports `plain-date-engine` resolves (native `Date`).
		alias: {
			'plain-date-engine': fileURLToPath(
				new URL('./src/lib/plain-date/date-impl.ts', import.meta.url),
			),
		},
	},
	optimizeDeps: {
		// Pre-bundle the Storybook addon entry points and the Aurelia renderer up
		// front. Otherwise Vite discovers them mid-run and reloads the first
		// browser test, which drops the Vitest runner ("failed to find the runner").
		include: [
			'@storybook/addon-a11y',
			'@storybook/addon-a11y/preview',
			'@storybook/addon-docs',
			'@storybook/addon-vitest',
			'@aurelia/storybook',
			'@aurelia/storybook/development',
			'@aurelia/i18n',
			'@aurelia/i18n/development',
			// The install banner restarts its cue on router events.
			'@aurelia/router',
			'@aurelia/router/development',
			'storybook/internal/csf',
			'storybook/test',
		],
	},
	test: {
		name,
		// A story's time grows with how busy the machine is: the timetable stories
		// build and scroll dozens of dated groups. `DealInWhenRowsArrive` takes
		// 3 s on a quiet laptop and, over 35 CI runs, 14 s at the median and
		// 30 s at worst, where a 30 s limit failed it. Each wait inside a story
		// has its own bound, so this limit only catches a story that hangs.
		testTimeout: 60_000,
		setupFiles: ['./.storybook/vitest.setup.ts'],
		browser: {
			enabled: true,
			headless: true,
			provider: playwright({
				contextOptions: {
					...(reducedMotion ? { reducedMotion: 'reduce' as const } : {}),
					...(moreContrast ? { contrast: 'more' as const } : {}),
				},
			}),
			// @storybook/addon-vitest 11 turns file writes off for the browser server
			// unless the config says otherwise. Without them a screenshot that does
			// not match fails as "Couldn't write file to fs" (the `-actual` image
			// cannot be saved), which hides the mismatch, and `--update` cannot
			// write a baseline. The server listens on localhost only; `allowExec`
			// stays off.
			api: { allowWrite: true },
			instances: [{ browser: 'chromium' }],
			commands: {
				parkPointer,
				pressAndHold,
				releasePointer,
				setSafeArea,
				swipeSideways,
				swipeVertically,
			},
			// One comparison for every visual baseline. pixelmatch's default
			// per-pixel colour threshold (0.1) let the filled button's change
			// from 65% to 57% lightness pass unnoticed; 0.05 catches it and
			// still renders every baseline in the pinned container without a
			// false mismatch.
			expect: {
				toMatchScreenshot: {
					comparatorName: 'pixelmatch',
					comparatorOptions: {
						allowedMismatchedPixelRatio: 0.001,
						threshold: 0.05,
					},
				},
			},
		},
	},
})

const storybookProject = storybookProjectFor({
	name: 'storybook',
	reducedMotion: false,
})
const storybookReducedMotionProject = storybookProjectFor({
	name: 'storybook-reduced-motion',
	tags: { include: ['reduced-motion'] },
	reducedMotion: true,
})
const storybookJaProject = storybookProjectFor({
	name: 'storybook-ja',
	tags: { exclude: ['latin-metrics'] },
	reducedMotion: false,
	language: 'ja',
})
const storybookMoreContrastProject = storybookProjectFor({
	name: 'storybook-more-contrast',
	tags: { include: ['more-contrast'] },
	reducedMotion: false,
	moreContrast: true,
})

// The `browser` project runs the specs named `*.browser.spec.ts` in the same
// Chromium as the stories: checks that need a real browser but no story and no
// component (the flash limit of Welcome's opening films, the window resizing that
// stories use). It takes none of the app's plugins: such a spec imports no
// template.
const browserProject = defineProject({
	test: {
		name: 'browser',
		include: ['src/**/*.browser.spec.ts', '.storybook/**/*.browser.spec.ts'],
		root: fileURLToPath(new URL('./', import.meta.url)),
		// Software WebGL draws some hundred pictures per test.
		testTimeout: 180_000,
		browser: {
			enabled: true,
			headless: true,
			provider: playwright(),
			screenshotFailures: false,
			instances: [{ browser: 'chromium' }],
		},
	},
})

// The local worker cap; see the comment on `maxWorkers` below.
function localMaxWorkers(exclusive: boolean): number {
	const cpus = availableParallelism()
	return Math.max(1, exclusive ? cpus - 1 : Math.floor(cpus / 2))
}

export default defineConfig({
	test: {
		watch: false,
		// Locally, use half the CPUs: with one worker per CPU, several worktrees
		// running tests at once starved each other until unrelated tests hit
		// the 5 s timeout and a run was killed for memory. Set on the root, the
		// cap bounds every project in the run together. CI runs one suite per
		// runner and keeps Vitest's default.
		//
		// GATE_EXCLUSIVE=1 is set by the user-level commit/push hook on the one
		// gate it lets run at a time across worktrees. No other test run
		// competes then, so the gate takes every CPU but one (left for the
		// editor): a lone unit run took 66 s at 8 workers and 80-102 s at 4.
		...(process.env.CI
			? {}
			: { maxWorkers: localMaxWorkers(process.env.GATE_EXCLUSIVE === '1') }),
		projects: [
			unitProject,
			unitNodeProject,
			scriptsProject,
			storybookProject,
			storybookReducedMotionProject,
			storybookMoreContrastProject,
			storybookJaProject,
			browserProject,
		],
		// Coverage is aggregated across projects at the root; the `unit` project is
		// the only instrumented suite. Thresholds are preserved from the pre-Vitest-4
		// single-config setup (spec: "Unit coverage thresholds are preserved").
		coverage: {
			provider: 'v8',
			// Instrument only files imported during the test run, matching the
			// pre-Vitest-4 measurement scope. Vitest 4's `all: true` default would
			// additionally instrument never-imported source files (routes, untested
			// services), collapsing branch coverage below the preserved thresholds
			// (spec: "Unit coverage thresholds are preserved").
			all: false,
			reporter: ['text', 'html', 'json-summary', 'json'],
			// statements/functions/lines keep their pre-upgrade values. `branches` is
			// recalibrated 78 → 60: Vitest 4's `@vitest/coverage-v8` switched to
			// AST-aware branch remapping (`ast-v8`), which counts far more branches
			// (optional chaining, nullish coalescing, template conditionals, default
			// params) than the old V8-native mapping. The same code measures ~61%
			// branches under the new metric vs ~78% before — a measurement-basis
			// change, not a real coverage regression. The gate stays enforced at the
			// new floor. See design.md (Vitest 4 branch-counting note).
			thresholds: {
				statements: 70,
				branches: 60,
				functions: 70,
				lines: 70,
			},
			exclude: [
				...configDefaults.coverage.exclude,
				'test/**',
				'*.config.*',
				'.storybook/**',
				'src/**/*.stories.ts',
				// Main entry points (not unit testable)
				'src/main.ts',
				'admin/main.ts',
				'organizer/main.ts',
				'reception/main.ts',
				// Canvas components (require complex setup, deferred)
				'src/components/artist-bubbles/**',
				// Scripts directory
				'scripts/**',
				// Temporary files (not part of the app)
				'tmp/**',
				// E2E test fixtures
				'e2e/**',
				// Standalone stylelint plugin sub-package — it ships its own test
				// suite; Vitest 4's `coverage.all` would otherwise instrument it and
				// regress the app thresholds (spec: "Unit coverage thresholds are
				// preserved").
				'stylelint-plugin-cube-css/**',
			],
		},
	},
})

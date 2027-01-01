import { defineConfig, devices } from '@playwright/test'

import { APP_ORIGIN, E2E_PORT } from './e2e/support/app-origin.ts'
import { viteWebServer } from './e2e/support/vite-web-server.ts'

/**
 * Read environment variables from file.
 * https://github.com/motdotla/dotenv
 */
// require('dotenv').config();

/** `E2E_SERVER=preview` runs the suite against a build instead of the dev server. */
const preview = process.env.E2E_SERVER === 'preview'

/**
 * How long an assertion waits in the projects that run WebKit, whose first
 * paint of a shadow or a blur is slow without a GPU. Mesa compiles the shaders
 * on the CPU and the page draws no frame meanwhile: 3.2 to 3.8 s the first time
 * the page-help sheet opens in a new container, so it came to rest after 4.6 to
 * 4.9 s, next to the default limit of 5 s (measured on 2027-01-02). Every CI
 * job starts with an empty shader cache.
 */
const WEBKIT_EXPECT = { timeout: 15_000 }

/**
 * See https://playwright.dev/docs/test-configuration.
 */
export default defineConfig({
	testDir: './e2e',
	/* Maximum time one test can run for. */
	timeout: 30 * 1000,
	expect: {
		/**
		 * Maximum time expect() should wait for the condition to be met.
		 * For example in `await expect(locator).toHaveText();`
		 */
		timeout: 5000,
	},
	/* Run tests in files in parallel */
	fullyParallel: true,
	/* Fail the build on CI if you accidentally left test.only in the source code. */
	forbidOnly: !!process.env.CI,
	/* Retry on CI only. A test that passes only on a retry still fails the
	 * run: a flaky test is fixed from its cause or deleted with the reason,
	 * never left to pass on a retry. The retry stays so the report marks the
	 * test flaky (and records its trace) instead of plain failed. */
	retries: process.env.CI ? 2 : 0,
	failOnFlakyTests: !!process.env.CI,
	/* Playwright's default (half the logical CPUs) on CI too. The scaffold's
	 * `workers: 1` ran 346 tests serially for ~8 minutes while `fullyParallel`
	 * runs them in parallel locally (cloud-provisioning#666). */
	/* Reporter to use. See https://playwright.dev/docs/test-reporters */
	reporter: 'html',
	/* Shared settings for all the projects below. See https://playwright.dev/docs/api/class-testoptions. */
	use: {
		/* Maximum time each action such as `click()` can take. Defaults to 0 (no limit). */
		actionTimeout: 0,
		/* Base URL to use in actions like `await page.goto('/')`. */
		// baseURL: 'http://localhost:3000',

		/* Collect trace when retrying the failed test. See https://playwright.dev/docs/trace-viewer */
		trace: 'on-first-retry',
	},

	projects: [
		// Layer 3: E2E Functional — user journeys (Desktop Chrome)
		{
			name: 'functional',
			testMatch: 'e2e/functional/**/*.spec.ts',
			testIgnore: [
				// Covered by onboarding project (Pixel 7 viewport)
				'e2e/functional/onboarding-flow.spec.ts',
				'e2e/functional/detail-sheet-dismiss.spec.ts',
				'e2e/functional/timetable-lane-classification.spec.ts',
				'e2e/functional/artist-image-ui.spec.ts',
				// Covered by webkit-repro / chromium-control projects (engine-specific)
				'e2e/functional/page-help-sheet-webkit.spec.ts',
				// Covered by the typefaces-* projects (phone profiles)
				'e2e/functional/typefaces.spec.ts',
			],
			use: {
				...devices['Desktop Chrome'],
				baseURL: APP_ORIGIN,
			},
		},
		// The user stories' screens, for people to page through: the tests tagged
		// `@flow`, at a phone size, each step's screenshot in the HTML report
		// (`bun run e2e:flows`, then `bun run playwright show-report`). Not run in CI:
		// the same tests run there in `functional`.
		{
			name: 'flows',
			testMatch: 'e2e/functional/**/*.spec.ts',
			grep: /@flow/,
			use: {
				...devices['Desktop Chrome'],
				viewport: { width: 412, height: 915 },
				baseURL: APP_ORIGIN,
			},
		},
		// WebKit regression guard: real WebKit engine, iPhone 14 viewport.
		// RED before the bottom-sheet dismiss fix, GREEN after.
		// Requires the WebKit browser to be installed:
		//   bun run playwright install webkit
		{
			name: 'webkit-repro',
			expect: WEBKIT_EXPECT,
			testMatch: 'e2e/functional/page-help-sheet-webkit.spec.ts',
			use: {
				...devices['iPhone 14'],
				browserName: 'webkit',
				baseURL: APP_ORIGIN,
			},
		},
		// Chromium control for the WebKit regression guard: same viewport, Chromium engine.
		// Must stay GREEN before and after the fix (proves the fix doesn't break Chromium).
		{
			name: 'chromium-control',
			testMatch: 'e2e/functional/page-help-sheet-webkit.spec.ts',
			use: {
				...devices['iPhone 14'],
				browserName: 'chromium',
				baseURL: APP_ORIGIN,
			},
		},
		// The shell chrome (bottom navigation, page header, FAB) on the real WebKit
		// engine, iPhone 14 viewport: the notch mask, offset-path arc and top-layer
		// FAB must hold on Safari as well as on Chromium (`functional`).
		{
			name: 'webkit-shell',
			expect: WEBKIT_EXPECT,
			testMatch: [
				'e2e/functional/fan-shell-navigation.spec.ts',
				'e2e/functional/action-menu-arc.spec.ts',
				'e2e/functional/action-menu-top-layer.spec.ts',
				// The timetable's deal-in without scroll-triggered animations.
				'e2e/functional/deal-in.spec.ts',
				// The month jump without scroll-state queries.
				'e2e/functional/month-jump.spec.ts',
				// Safari downloads Noto Sans JP: it draws no local() Noto.
				'e2e/functional/local-noto.spec.ts',
				// The iPhone's install guide: no PushManager outside the home screen.
				'e2e/functional/stage-setup-flow.spec.ts',
				// An out-of-gamut oklch() canvas pixel, on the main thread and in a Worker.
				'e2e/functional/artist-oklch-canvas.spec.ts',
				// Welcome's films, their sound and the change the scroll drives.
				'e2e/functional/welcome-opening.spec.ts',
			],
			// Only the tests whose outcome depends on the engine carry `@webkit`
			// (the notch mask, the offset-path arc, the top layer, Safari's fonts
			// and its missing scroll-driven features); the rest run in `functional`.
			grep: /@webkit/,
			use: {
				...devices['iPhone 14'],
				browserName: 'webkit',
				baseURL: APP_ORIGIN,
			},
		},
		// The virtual ticket on the real WebKit engine, iPhone 14 viewport: Safari
		// on iOS is a supported browser, the owner has no iPhone, and the share
		// image's SVG foreignObject export behaves differently on WebKit. Chromium
		// runs the same spec in `functional`.
		{
			name: 'webkit-virtual-ticket',
			expect: WEBKIT_EXPECT,
			testMatch: 'e2e/functional/virtual-ticket.spec.ts',
			use: {
				...devices['iPhone 14'],
				browserName: 'webkit',
				baseURL: APP_ORIGIN,
			},
		},
		// The organizer members' guide and the console's 使い方 on the real WebKit
		// engine, iPhone 14 viewport: the guide spec asks for the browsers the
		// console supports, Safari on iOS among them, and `functional` runs only
		// Chromium. Only the phone checks run here.
		{
			name: 'webkit-organizer-guide',
			expect: WEBKIT_EXPECT,
			testMatch: 'e2e/functional/organizer-guide.spec.ts',
			grep: /"Opened on a phone"|"Help on a phone"/,
			use: {
				...devices['iPhone 14'],
				browserName: 'webkit',
				baseURL: APP_ORIGIN,
			},
		},
		// The fan app's typefaces as drawn, on the two phone profiles the
		// design-tokens spec names. Both run Chromium: only its DevTools protocol
		// reports which font drew each glyph.
		{
			name: 'typefaces-pixel7',
			testMatch: 'e2e/functional/typefaces.spec.ts',
			use: {
				...devices['Pixel 7'],
				baseURL: APP_ORIGIN,
			},
		},
		{
			name: 'typefaces-iphone',
			testMatch: 'e2e/functional/typefaces.spec.ts',
			use: {
				...devices['iPhone 14'],
				browserName: 'chromium',
				baseURL: APP_ORIGIN,
			},
		},
		// Layer 3: E2E Functional — onboarding flows (Pixel 7 mobile)
		{
			name: 'onboarding',
			testMatch: [
				'e2e/functional/onboarding-flow.spec.ts',
				'e2e/functional/detail-sheet-dismiss.spec.ts',
				'e2e/functional/timetable-lane-classification.spec.ts',
				'e2e/functional/artist-image-ui.spec.ts',
			],
			use: {
				...devices['Pixel 7'],
				baseURL: APP_ORIGIN,
			},
		},
		// Layer 3: Smoke — console error detection
		{
			name: 'smoke',
			testMatch: 'e2e/smoke/**/*.spec.ts',
			// post-deploy.spec.ts runs from playwright.smoke.config.mjs against
			// a live URL — exclude here so it never picks up the local dev
			// server's baseURL.
			testIgnore: 'e2e/smoke/post-deploy.spec.ts',
			use: {
				...devices['Desktop Chrome'],
				baseURL: APP_ORIGIN,
			},
		},
		// Visual regression has moved to component-level Storybook browser tests
		// (Vitest `toMatchScreenshot`, `bun run test-storybook`). The page-level
		// Playwright `mobile-visual` / `authenticated-visual` projects and their
		// `e2e/visual/**` specs were retired to keep a single visual-regression
		// pipeline (OpenSpec `adopt-storybook-component-testing`). Page-level route
		// composition remains covered by the functional/smoke e2e projects.
		// Layer 5: PWA — service worker tests.
		// These live in `playwright.pwa.config.mjs`, NOT here: they must run
		// against a production build (`vite preview`), because only the build emits a service worker.
		// Running them against this config's dev server would verify nothing. See that file for the known gap.
		// Authenticated E2E (non-visual).
		//
		// NOT RUN IN CI, and cannot be: `storageState` is produced by
		// `bun run auth:capture:password`, which drives a real OIDC login against
		// the dev Zitadel using a credential held in ESC. CI has no way to obtain
		// it, and `.auth/` is gitignored.
		//
		// KNOWN GAP: pwa-settings.spec.ts is the only spec this project owns, so
		// the push-notification settings surface has no pipeline coverage. Note
		// that the spec stubs `navigator.serviceWorker` wholesale, so it would not
		// constitute workbox coverage even if it did run — that is covered by
		// playwright.pwa.config.mjs instead.
		{
			name: 'authenticated',
			testMatch: 'e2e/pwa/pwa-settings.spec.ts',
			use: {
				...devices['Desktop Chrome'],
				storageState: '.auth/storageState.json',
			},
		},
	],

	/* Folder for test artifacts such as screenshots, videos, traces, etc. */
	outputDir: 'test-results/',

	/* Run your local dev server before starting the tests. The post-deploy
     smoke spec runs from a dedicated config (playwright.smoke.config.mjs)
     so it never starts a webServer — this file is for local-dev / CI
     tests only. */
	webServer: viteWebServer(
		preview
			? /* The app built into `dist/` by
       `NODE_ENV=development bun scripts/build.ts` (run it first; CI builds once per
       job). `NODE_ENV=development` keeps `import.meta.env.DEV` true in the
       bundle (`--mode development` alone leaves NODE_ENV=production), so
       dev-only hooks such as `?devPreview=1` stay and the service worker stays
       unregistered. */
				`bun run vite preview --port ${E2E_PORT} --strictPort`
			: `bun run start -- --port ${E2E_PORT} --strictPort`,
	),
})

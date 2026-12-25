import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

import { defineConfig, devices } from '@playwright/test'

import { APP_ORIGIN, E2E_PORT } from './e2e/support/app-origin.ts'
import { viteWebServer } from './e2e/support/vite-web-server.ts'

/* The fonts the screens are drawn in (see `fonts.conf`). */
const fontsConf = fileURLToPath(
	new URL('./e2e/install-screenshots/fonts.conf', import.meta.url),
)
const drawnWith = execFileSync(
	'fc-match',
	['--format=%{family}', 'system-ui'],
	{
		env: { ...process.env, FONTCONFIG_FILE: fontsConf },
		encoding: 'utf8',
	},
)
if (!drawnWith.includes('Noto Sans JP')) {
	throw new Error(
		`install screenshots need the font Noto Sans JP installed; system-ui resolves to "${drawnWith}"`,
	)
}

/**
 * Renders the install dialog's screenshots into `public/install-screenshots/`
 * (`bun run screenshots:install`). Its own config, and run by hand only: it
 * rewrites committed images from data captured in production, so neither CI nor
 * the e2e suite runs it.
 */
export default defineConfig({
	testDir: './e2e/install-screenshots',
	testMatch: '**/*.shots.ts',
	timeout: 90 * 1000,
	expect: { timeout: 30_000 },
	/* One at a time: the canvas animates, and a busy machine slows it. */
	workers: 1,
	reporter: 'list',
	projects: [
		{
			name: 'install-screenshots',
			use: {
				...devices['Pixel 7'],
				// 824 × 1830 px, the size the manifest declares.
				viewport: { width: 412, height: 915 },
				deviceScaleFactor: 2,
				locale: 'ja-JP',
				timezoneId: 'Asia/Tokyo',
				colorScheme: 'dark',
				serviceWorkers: 'block',
				baseURL: APP_ORIGIN,
				launchOptions: {
					env: { ...process.env, FONTCONFIG_FILE: fontsConf },
				},
			},
		},
	],
	outputDir: 'test-results/install-screenshots/',
	/* The production build, so the screens are the ones fans see. */
	webServer: viteWebServer(
		`bun run build && bun run vite preview --port ${E2E_PORT} --strictPort`,
		180_000,
	),
})

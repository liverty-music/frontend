import { defineConfig } from '@playwright/test'

/**
 * The production build behind the Caddy image the Dockerfile ships, for what
 * only the Caddyfile does (headers, templates, proxies). The spec starts the
 * container itself; it needs Docker, so it has its own config and CI job.
 *
 * Usage:
 *   bun run build && bun run test:caddy
 */
export default defineConfig({
	testDir: './e2e/caddy',
	timeout: 60 * 1000,
	// One container for the whole run.
	workers: 1,
	forbidOnly: !!process.env.CI,
	reporter: 'list',
	outputDir: 'test-results/caddy/',
})

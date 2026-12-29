import { defineConfig } from '@playwright/test'

/**
 * What only a Caddyfile does (headers, templates, proxies, timeouts), checked
 * on the Caddy image the app's Dockerfile ships. Each spec starts its
 * containers itself; they need Docker (and the asset-store spec Chromium), so
 * they have their own config and CI job.
 *
 * Usage:
 *   bun run build && bun run test:caddy
 */
export default defineConfig({
	testDir: './e2e/caddy',
	timeout: 60 * 1000,
	// One container at a time.
	workers: 1,
	forbidOnly: !!process.env.CI,
	reporter: 'list',
	outputDir: 'test-results/caddy/',
})

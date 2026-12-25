import { readdirSync, readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

import { viteWebServer } from '../e2e/support/vite-web-server'

/**
 * No Playwright configuration makes Playwright connect to a port that may be
 * closed: under WSL's mirrored networking the run hangs there before it starts
 * its server (e2e/support/vite-web-server.ts).
 */

const configs = readdirSync('.').filter((file) =>
	/^playwright\..*config\.mjs$/.test(file),
)

describe('the servers of the Playwright configurations', () => {
	it('finds the configurations', () => {
		expect(configs).toContain('playwright.config.mjs')
	})

	it.each(configs)('%s starts its server through viteWebServer', (file) => {
		const servers = readFileSync(file, 'utf8').matchAll(/\bwebServer:\s*(\S+)/g)
		for (const [, server] of servers) {
			expect(server).toMatch(/^viteWebServer\(/)
		}
	})

	it('waits for the output, not for a port or a URL', () => {
		const server = viteWebServer('vite')
		expect(server).not.toHaveProperty('port')
		expect(server).not.toHaveProperty('url')
		expect('  ➜  Local:   http://localhost:9000/').toMatch(server.wait.stdout)
	})
})

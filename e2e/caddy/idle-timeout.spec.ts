/**
 * How long each app's web server keeps an idle connection. It is read from the
 * configuration Caddy makes of the app's Caddyfile, on the image the app's
 * Dockerfile ships, so no test has to wait out the timeout.
 *
 * Needs Docker:
 *   bun run test:caddy
 */
import { execFileSync } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { resolve } from 'node:path'

import { expect, test } from '@playwright/test'

import { pullImage } from '../../scripts/pull-image.lib'
import { caddyImageOf } from './caddy-image'

/** How long the load balancer keeps an idle connection to a server; fixed. */
const LOAD_BALANCER_IDLE_SECONDS = 600

interface AdaptedConfig {
	apps: {
		http: {
			/** `idle_timeout` is in nanoseconds; absent means Caddy's 5 minutes. */
			servers: Record<string, { idle_timeout?: number }>
		}
	}
}

/** One per app: a new app's Caddyfile is checked without editing this spec. */
const caddyfiles = readdirSync(resolve('.')).filter((name) =>
	/^Caddyfile(\.|$)/.test(name),
)

const dockerfileOf = (caddyfile: string) =>
	caddyfile.replace('Caddyfile', 'Dockerfile')

test.beforeAll(async () => {
	// The first pull on a machine downloads the image, which took over
	// 70 seconds on a CI runner; how fast the registry answers is not under test.
	test.setTimeout(5 * 60 * 1000)
	for (const image of new Set(
		caddyfiles.map((name) => caddyImageOf(dockerfileOf(name))),
	)) {
		await pullImage(image)
	}
})

for (const caddyfile of caddyfiles) {
	test(`${caddyfile} keeps an idle connection longer than the load balancer`, () => {
		// @spec components/infrastructure/fan/web/global/page-delivery "Page opened after a quiet period"
		const image = caddyImageOf(dockerfileOf(caddyfile))
		const config = JSON.parse(
			execFileSync('docker', [
				'run',
				'--rm',
				`--volume=${resolve(caddyfile)}:/etc/caddy/Caddyfile:ro`,
				image,
				'caddy',
				'adapt',
				'--config',
				'/etc/caddy/Caddyfile',
			]).toString(),
		) as AdaptedConfig

		const servers = Object.values(config.apps.http.servers)
		expect(servers).not.toHaveLength(0)
		for (const server of servers) {
			expect(
				(server.idle_timeout ?? 0) / 1e9,
				'idle timeout in seconds',
			).toBeGreaterThan(LOAD_BALANCER_IDLE_SECONDS)
		}
	})
}

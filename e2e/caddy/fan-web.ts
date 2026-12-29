import { execFileSync } from 'node:child_process'
import {
	chmodSync,
	cpSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import { expect } from '@playwright/test'

import { pullImage } from '../../scripts/pull-image.lib'
import { caddyImageOf } from './caddy-image'

export type FanWeb = {
	base: string
	/** The mounted `/config.json`, which a test may rewrite or remove. */
	configFile: string
	stop: () => void
}

/**
 * The fan web's server, as its image runs it, over a copy of `dist/` whose
 * `/config.json` is `config` of the build's own. Needs Docker and a build.
 */
export async function startFanWeb(
	config: (own: string) => string,
): Promise<FanWeb> {
	const srv = mkdtempSync(join(tmpdir(), 'fan-web-'))
	chmodSync(srv, 0o755)
	cpSync(resolve('dist'), srv, { recursive: true })
	const configFile = join(srv, 'config.json')
	writeFileSync(configFile, config(readFileSync(configFile, 'utf8')))
	const image = caddyImageOf('Dockerfile')
	await pullImage(image)
	const id = execFileSync('docker', [
		'run',
		'--detach',
		'--rm',
		'--publish=127.0.0.1::80',
		`--volume=${srv}:/srv:ro`,
		`--volume=${resolve('Caddyfile')}:/etc/caddy/Caddyfile:ro`,
		image,
	])
		.toString()
		.trim()
	const published = execFileSync('docker', ['port', id, '80/tcp'])
		.toString()
		.split('\n')[0]
	const base = `http://${published}`
	await expect
		.poll(() =>
			fetch(`${base}/config.json`).then(
				(r) => r.status,
				() => 0,
			),
		)
		.toBe(200)
	return {
		base,
		configFile,
		stop: () => {
			execFileSync('docker', ['rm', '--force', id])
			rmSync(srv, { recursive: true, force: true })
		},
	}
}

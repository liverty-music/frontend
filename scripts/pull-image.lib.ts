/**
 * Downloads a Docker image before `docker run` needs it. Docker retries a
 * layer, but not the manifest request, so one failed answer of the registry
 * would fail the run.
 */

import { execFileSync } from 'node:child_process'

import { type RetryOptions, withRetry } from './retry.lib'

const run = (args: string[]): void => {
	// `image inspect` fails for an image to be pulled, which is not an error:
	// only a pull's message belongs in the log.
	const stderr = args[0] === 'pull' ? 'inherit' : 'ignore'
	execFileSync('docker', args, { stdio: ['ignore', 'ignore', stderr] })
}

/**
 * Pulls `image` unless the machine holds it. The CLI's exit status does not
 * tell a temporary failure from a lasting one, so every failed pull is tried
 * again.
 */
export async function pullImage(
	image: string,
	{
		docker = run,
		waitsMs,
	}: { docker?: typeof run } & Pick<RetryOptions, 'waitsMs'> = {},
): Promise<void> {
	try {
		docker(['image', 'inspect', image])
		return
	} catch {
		// Not on this machine yet.
	}
	await withRetry(() => docker(['pull', image]), { waitsMs })
}

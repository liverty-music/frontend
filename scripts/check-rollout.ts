/**
 * The release workflow's wait for production: fails when the new release is not
 * served in time, or when any page or file asked for during the rollout could
 * not be used (`push-image.yaml`, "Wait until production serves the release").
 *
 * Needs FAN_URL, ORGANIZER_URL, EXPECTED_FAN and EXPECTED_ORGANIZER (the entry
 * scripts, read from the promoted images). ROLLOUT_TIMEOUT_SECONDS shortens the
 * wait, for a run against servers on this machine.
 */
import { appendFileSync } from 'node:fs'

import { watchRollout } from './check-rollout.lib'

function required(name: string): string {
	const value = process.env[name]
	if (!value) throw new Error(`${name} is not set`)
	return value
}

const apps = [
	{ url: required('FAN_URL'), entry: required('EXPECTED_FAN') },
	{ url: required('ORGANIZER_URL'), entry: required('EXPECTED_ORGANIZER') },
]
for (const app of apps) console.log(`Expecting ${app.entry} at ${app.url}`)

const report = await watchRollout(apps, {
	settled: 30,
	pauseMs: 1000,
	timeoutMs: Number(process.env.ROLLOUT_TIMEOUT_SECONDS ?? 18 * 60) * 1000,
	log: (line) => console.log(`[${new Date().toISOString()}] ${line}`),
})

console.log(`Loaded ${report.pages} pages and ${report.files} files.`)
for (const [what, times] of report.failures) {
	console.log(`::error::${what} (${times} times)`)
}
// For the workflow: the smoke test runs against a release that is served.
if (report.rolledOut && process.env.GITHUB_OUTPUT) {
	appendFileSync(process.env.GITHUB_OUTPUT, 'served=true\n')
}
if (!report.rolledOut) {
	console.log('::error::Timed out waiting for the release to be served')
}
if (!report.rolledOut || report.failures.size > 0) process.exit(1)
console.log('Release served by every server, and every file loaded.')

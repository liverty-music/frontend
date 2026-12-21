/**
 * Fails when the Bun version the Dockerfiles install differs from `.tool-versions`
 * (the pin CI and mise read). The Dockerfiles take the `bun` binary from the
 * `oven/bun:<version>-alpine` image, whose tag cannot read a file, so Renovate
 * updates the two places separately and this check keeps them equal.
 *
 * Exits 0 on success, 1 on failure. Run via `bun scripts/check-bun-version.ts`.
 */
import { readdirSync, readFileSync } from 'node:fs'

const pinned =
	readFileSync('.tool-versions', 'utf8').match(/^bun\s+(\S+)/m)?.[1] ?? ''
const failures: string[] = []
const dockerfiles = readdirSync('.').filter((f) => f.startsWith('Dockerfile'))
for (const file of dockerfiles) {
	const match = readFileSync(file, 'utf8').match(/^FROM oven\/bun:([^-@\s]+)/m)
	if (!match) failures.push(`${file}: no "FROM oven/bun:<version>" stage`)
	else if (match[1] !== pinned)
		failures.push(
			`${file}: oven/bun:${match[1]} but .tool-versions is ${pinned}`,
		)
}
if (dockerfiles.length === 0) failures.push('no Dockerfile found')
if (failures.length > 0) {
	console.error(failures.join('\n'))
	process.exit(1)
}
console.log(
	`bun version OK (${pinned} in .tool-versions and ${dockerfiles.length} Dockerfiles)`,
)

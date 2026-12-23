/**
 * Fails when `.github/ci-image/Dockerfile` pins a Playwright or Bun version that
 * differs from the repository's own: `@playwright/test` in package.json (the
 * browser build the committed screenshot baselines were made with) and
 * `.tool-versions` (the Bun version everything else runs).
 *
 * Exits 0 on success, 1 on failure. Run via `bun scripts/check-ci-image.ts`.
 */
import { readFileSync } from 'node:fs'

const dockerfile = readFileSync('.github/ci-image/Dockerfile', 'utf8')
const bun =
	readFileSync('.tool-versions', 'utf8').match(/^bun\s+(\S+)/m)?.[1] ?? ''
const playwright =
	JSON.parse(readFileSync('package.json', 'utf8')).devDependencies?.[
		'@playwright/test'
	] ?? ''
const failures: string[] = []

const imageBun = dockerfile.match(/^FROM oven\/bun:([^-@\s]+)/m)?.[1]
if (imageBun !== bun)
	failures.push(`oven/bun:${imageBun} but .tool-versions is ${bun}`)

const imagePlaywright = dockerfile.match(
	/^FROM mcr\.microsoft\.com\/playwright:v([\d.]+)-noble/m,
)?.[1]
if (imagePlaywright !== playwright.replace(/^[\^~]/, ''))
	failures.push(
		`playwright:v${imagePlaywright} but @playwright/test is ${playwright}`,
	)

if (failures.length > 0) {
	console.error(`.github/ci-image/Dockerfile: ${failures.join('; ')}`)
	process.exit(1)
}
console.log(`ci image OK (Playwright ${imagePlaywright}, Bun ${bun})`)

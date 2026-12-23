/**
 * Fails when `node_modules` holds a version of an exactly pinned dependency
 * other than the one package.json pins (see check-installed-dependencies.lib.ts
 * for why that matters). Fix: `bun install --frozen-lockfile`.
 *
 * Exits 0 on success, 1 on failure. Run via `bun scripts/check-installed-dependencies.ts`.
 */
import { existsSync, readFileSync } from 'node:fs'

import { staleDependencies } from './check-installed-dependencies.lib'

const pkg = JSON.parse(readFileSync('package.json', 'utf8'))
const stale = staleDependencies(pkg, (name) => {
	const file = `node_modules/${name}/package.json`
	return existsSync(file)
		? JSON.parse(readFileSync(file, 'utf8')).version
		: null
})

if (stale.length > 0) {
	for (const dep of stale)
		console.error(
			`${dep.name}: package.json pins ${dep.pinned}, node_modules has ${dep.installed ?? 'nothing'}`,
		)
	console.error('Run `bun install --frozen-lockfile`.')
	process.exit(1)
}
console.log('installed dependencies match package.json')

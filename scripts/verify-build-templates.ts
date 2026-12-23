/**
 * Post-build assertion entry. Delegates the work to
 * `verify-build-templates.lib.ts` (which is pure and testable) and maps
 * the returned result to console output + exit code.
 *
 * Run via `bun run verify:build-templates` (wired into the Dockerfile
 * RUN that follows `bun run build`, and the `prod-build` job of PR CI).
 */

import { argv, exit } from 'node:process'

import { checkBuildTemplates } from './verify-build-templates.lib'

function run(distDir: string): never {
	const result = checkBuildTemplates(distDir)
	switch (result.kind) {
		case 'missing-assets':
			console.error(
				`[verify-build-templates] assets directory not found: ${result.assetsDir}. Did you run \`bun run build\` first?`,
			)
			return exit(2)
		case 'failed':
			console.error('[verify-build-templates] FAILED:')
			for (const f of result.failures) console.error(`  - ${f}`)
			return exit(1)
		case 'ok':
			console.log(
				`[verify-build-templates] OK: all ${result.checked} route chunks contain expected template markers`,
			)
			return exit(0)
	}
}

run(argv[2] ?? 'dist')

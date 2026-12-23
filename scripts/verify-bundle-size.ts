/**
 * Post-build assertion: the fan app's start-up JavaScript stays within its
 * budget (`bun run verify:bundle-size`, in CI's production build job). A first
 * visit on a slow network downloads all of it before it shows anything.
 *
 * Raise the budget only when the growth belongs on the first screen; otherwise
 * import it when it is needed.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { argv, exit } from 'node:process'

import {
	deferredChunkProblems,
	judge,
	startUpScripts,
	validateDescriptorProblems,
} from './verify-bundle-size.lib'

const dist = argv[2] ?? 'dist'
const { files, bytes } = startUpScripts(dist)
const { ok, report } = judge(bytes)
const problems = [
	...validateDescriptorProblems(
		files.map((f) => readFileSync(join(dist, 'assets', f), 'utf8')),
	),
	...deferredChunkProblems(
		readdirSync(join(dist, 'assets')),
		files,
		readFileSync(join(dist, 'sw.js'), 'utf8'),
	),
]
if (problems.length > 0) {
	console.error(
		`[verify-bundle-size] FAILED: what the first screen should leave out:\n  ${problems.join('\n  ')}`,
	)
	exit(1)
}
if (!ok) {
	console.error(`[verify-bundle-size] FAILED: ${report}, ${files.length} files`)
	exit(1)
}
console.log(`[verify-bundle-size] OK: ${report}, ${files.length} files`)

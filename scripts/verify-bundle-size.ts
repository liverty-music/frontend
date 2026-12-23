/**
 * Post-build assertion: the fan app's start-up JavaScript and stylesheets
 * stay within their budgets (`bun run verify:bundle-size`, in CI's production
 * build job). A first visit on a slow network downloads all of them before it
 * shows anything.
 *
 * Raise a budget only when the growth belongs on the first screen; otherwise
 * import it when it is needed.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { argv, exit } from 'node:process'

import {
	BUDGET_BYTES,
	deferredChunkProblems,
	judge,
	startUpScripts,
	startUpStylesheets,
	STYLESHEET_BUDGET_BYTES,
	validateDescriptorProblems,
} from './verify-bundle-size.lib'

const dist = argv[2] ?? 'dist'
const { files, bytes } = startUpScripts(dist)
const stylesheets = startUpStylesheets(dist)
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
const sizes = [
	{ kind: 'JavaScript', files, ...judge(bytes, BUDGET_BYTES) },
	{
		kind: 'stylesheets',
		files: stylesheets.files,
		...judge(stylesheets.bytes, STYLESHEET_BUDGET_BYTES),
	},
]
for (const { kind, files, ok, report } of sizes) {
	const line = `${kind}: ${report}, ${files.length} file(s)`
	if (ok) console.log(`[verify-bundle-size] OK: ${line}`)
	else console.error(`[verify-bundle-size] FAILED: ${line}`)
}
if (sizes.some(({ ok }) => !ok)) exit(1)

/**
 * Post-build assertion: the fan app's start-up JavaScript stays within its
 * budget (`bun run verify:bundle-size`, in CI's production build job). A first
 * visit on a slow network downloads all of it before it shows anything.
 *
 * Raise the budget only when the growth belongs on the first screen; otherwise
 * import it when it is needed.
 */
import { argv, exit } from 'node:process'
import { judge, startUpScripts } from './verify-bundle-size.lib'

const { files, bytes } = startUpScripts(argv[2] ?? 'dist')
const { ok, report } = judge(bytes)
if (!ok) {
	console.error(`[verify-bundle-size] FAILED: ${report}, ${files.length} files`)
	exit(1)
}
console.log(`[verify-bundle-size] OK: ${report}, ${files.length} files`)

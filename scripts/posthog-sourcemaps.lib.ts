/**
 * The source map upload to PostHog Error Tracking, with `hog`. Nothing it does
 * to a built file may depend on the release: two releases with the same code
 * must build the same files under the same names (OpenSpec change
 * keep-every-release-loadable, design D9). The release reaches the app through
 * the entry page instead (`src/lib/analytics/release-id.ts`).
 */
import { spawn } from 'node:child_process'
import { tmpdir } from 'node:os'

import { RELEASE_ID_META } from '../src/lib/analytics/release-id'

const RELEASE_NAME = 'liverty-music-frontend'

/** The `hog` binary and the environment that names the project and its key. */
export type Hog = { bin: string; env: NodeJS.ProcessEnv }

/**
 * Runs one `hog error-tracking` command and returns what it printed. It runs
 * outside the checkout: in one, `hog` takes a release from git by itself and
 * writes it into the built files. Name the files by their absolute paths.
 */
function run(hog: Hog, ...args: string[]): Promise<string> {
	return new Promise((done, fail) => {
		const child = spawn(hog.bin, ['error-tracking', ...args], {
			cwd: tmpdir(),
			env: hog.env,
			stdio: ['ignore', 'pipe', 'inherit'],
		})
		let out = ''
		child.stdout.on('data', (chunk) => {
			out += chunk
		})
		child.on('error', fail)
		child.on('close', (code) => {
			if (code === 0) done(out)
			else fail(new Error(`hog error-tracking ${args[0]} failed\n${out}`))
		})
	})
}

/**
 * Adds chunk IDs, which come from each file's content, to the built files under
 * `dir`. Returns the ID of the release PostHog records for `version`, the
 * commit; undefined without one.
 */
export async function injectChunkIds(
	hog: Hog,
	dir: string,
	version: string | undefined,
): Promise<string | undefined> {
	// No release flags: with them `inject` writes the release ID into each file.
	await run(hog, 'inject', dir)
	if (!version) return undefined
	const id = (
		await run(
			hog,
			'release',
			'--release-name',
			RELEASE_NAME,
			'--release-version',
			version,
			'-o',
			'text',
		)
	).trim()
	if (!id) throw new Error(`hog gave no release ID for ${version}`)
	return id
}

/** Uploads the source maps under `dir` and deletes them. */
export async function uploadSourceMaps(hog: Hog, dir: string): Promise<void> {
	process.stdout.write(await run(hog, 'upload', '--delete-after', dir))
}

/** The page naming the release its errors belong to. */
export function withReleaseId(html: string, id: string): string {
	return html.replace(
		'</head>',
		`  <meta name="${RELEASE_ID_META}" content="${id}">\n</head>`,
	)
}

/**
 * The built files that register a PostHog release, as `inject` makes them when
 * it finds one (its flags, `posthog.json` or git). `files` maps each file's name
 * to its text.
 */
export function filesWithReleaseId(
	files: ReadonlyMap<string, string>,
): string[] {
	return [...files]
		.filter(([, text]) => /_posthogReleaseId\s*\|\|\s*"/.test(text))
		.map(([name]) => name)
}

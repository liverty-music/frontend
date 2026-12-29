/**
 * Writes a brotli copy next to every text file of a build that is the same for
 * each request, which Caddy serves as is (`file_server { precompressed br }`).
 * Two kinds of files are left out:
 *
 * - pages, because Caddy writes them per request (`templates`, which cannot
 *   read a compressed file);
 * - `config.json`, because each environment mounts its own file over the
 *   build's, and Caddy would prefer the build's copy to it.
 *
 * Runs after the build, not inside it, because the source-map upload
 * rewrites the chunks after they are written.
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { argv } from 'node:process'
import { brotliCompressSync, constants } from 'node:zlib'

/**
 * Brotli copies and the formats that are compressed or binary already. Any
 * other file of a build is taken for text, so a new kind of one is not missed.
 */
const NOT_TEXT = /\.(br|ico|jpe?g|png|webp|woff2?)$/
const PAGE = /\.html$/

const dist = argv[2] ?? 'dist'
let files = 0
for (const entry of readdirSync(dist, {
	recursive: true,
	withFileTypes: true,
})) {
	if (!entry.isFile() || NOT_TEXT.test(entry.name) || PAGE.test(entry.name)) {
		continue
	}
	const path = join(entry.parentPath, entry.name)
	if (relative(dist, path) === 'config.json') continue
	const source = readFileSync(path)
	writeFileSync(
		`${path}.br`,
		brotliCompressSync(source, {
			params: {
				[constants.BROTLI_PARAM_QUALITY]: constants.BROTLI_MAX_QUALITY,
				[constants.BROTLI_PARAM_SIZE_HINT]: source.length,
			},
		}),
	)
	files++
}
if (files === 0) throw new Error(`Nothing to compress under ${dist}`)
console.log(`[precompress] ${files} files under ${dist}`)

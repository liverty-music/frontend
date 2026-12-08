/**
 * Writes a brotli copy next to each text file under `<dist>/assets/`, which
 * Caddy serves as is (`file_server { precompressed br }`). Only `assets/`: its
 * files are content-hashed and never templated, while `/concerts/*` runs the
 * entry document through templates, which cannot read a compressed file.
 *
 * Runs after `vite build`, not as a Vite plugin, because the source-map upload
 * rewrites the chunks after they are written.
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { argv } from 'node:process'
import { brotliCompressSync, constants } from 'node:zlib'

const COMPRESSIBLE = /\.(css|js|json|svg|wasm)$/

const assets = join(argv[2] ?? 'dist', 'assets')
let files = 0
for (const entry of readdirSync(assets, {
	recursive: true,
	withFileTypes: true,
})) {
	if (!entry.isFile() || !COMPRESSIBLE.test(entry.name)) continue
	const path = join(entry.parentPath, entry.name)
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
if (files === 0) throw new Error(`Nothing to compress under ${assets}`)
console.log(`[precompress] ${files} files under ${assets}`)

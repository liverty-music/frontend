/**
 * Fails when the fan service worker (`dist/sw.js`) precaches a file of the
 * admin or organizer app, which would make every fan download it (OpenSpec
 * `add-admin-console`, design "Risks"), leaves out a font of the fan app, holds a
 * built file outside `assets/`, or holds no manifest at all.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

import {
	builtOutsideAssets,
	missingFonts,
	otherAppUrls,
	precachedUrls,
} from './verify-precache.lib'

const dist = resolve(import.meta.dir, '..', process.argv[2] ?? 'dist')
const urls = precachedUrls(readFileSync(join(dist, 'sw.js'), 'utf8'))
if (urls.length === 0) {
	console.error('[verify-precache] sw.js holds no precache manifest')
	process.exit(1)
}
const leaked = otherAppUrls(urls)
if (leaked.length > 0) {
	console.error(`[verify-precache] precached: ${leaked.join(', ')}`)
	process.exit(1)
}
const publicDir = resolve(import.meta.dir, '..', 'public')
const loose = builtOutsideAssets(
	urls,
	readdirSync(publicDir, { recursive: true, encoding: 'utf8' }),
)
if (loose.length > 0) {
	console.error(`[verify-precache] outside assets/: ${loose.join(', ')}`)
	process.exit(1)
}
const missing = missingFonts(readdirSync(join(dist, 'assets')), urls)
if (missing.length > 0) {
	console.error(`[verify-precache] not precached: ${missing.join(', ')}`)
	process.exit(1)
}
console.log(
	`[verify-precache] OK: ${urls.length} precached files, none of the admin or organizer app`,
)

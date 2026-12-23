/**
 * Writes `src/styles/artist-palette.css` from `src/adapter/view/artist-colors.ts`
 * (`bun scripts/generate-artist-palette.ts`). A unit test fails when the
 * committed file differs from `artistPaletteCss()`.
 */
import { writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

import { artistPaletteCss } from '../src/adapter/view/artist-colors'

const target = join(
	resolve(import.meta.dir, '..'),
	'src',
	'styles',
	'artist-palette.css',
)
writeFileSync(target, artistPaletteCss())
console.log(`wrote ${target}`)

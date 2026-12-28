/**
 * Writes the two cell patterns of Discovery's rippling light,
 * `src/components/discovery-water/water-cells-{a,b}.webp`
 * (`bun scripts/generate-water-cells.ts`). Each is a seamless 128 px tile of
 * the edges between the cells around 20 points, which the page shows
 * enlarged. They ship as files, so nothing is computed at start-up.
 */
import { join, resolve } from 'node:path'

import sharp from 'sharp'

const SIDE = 128
const POINTS = 20

/** A repeatable sequence in [0, 1) from `seed` (Lehmer, modulus 2^31 - 1). */
function random(seed: number): () => number {
	let state = seed
	return () => {
		state = (state * 16807) % 2147483647
		return state / 2147483647
	}
}

/** The tile's RGBA pixels: light where two cells meet, fading into them. */
function cells(seed: number): Uint8Array {
	const next = random(seed)
	const points = Array.from({ length: POINTS }, () => [
		next() * SIDE,
		next() * SIDE,
	])
	const pixels = new Uint8Array(SIDE * SIDE * 4)
	for (let y = 0; y < SIDE; y++) {
		for (let x = 0; x < SIDE; x++) {
			// The distances to the two nearest points, around the tile's edges.
			let near = Number.POSITIVE_INFINITY
			let second = Number.POSITIVE_INFINITY
			for (const [px, py] of points) {
				const dx = Math.abs(x - px)
				const dy = Math.abs(y - py)
				const d = Math.hypot(Math.min(dx, SIDE - dx), Math.min(dy, SIDE - dy))
				if (d < near) {
					second = near
					near = d
				} else if (d < second) {
					second = d
				}
			}
			const i = (y * SIDE + x) * 4
			pixels[i] = 120
			pixels[i + 1] = 205
			pixels[i + 2] = 255
			pixels[i + 3] = Math.round(255 * Math.exp(-(second - near) / 8))
		}
	}
	return pixels
}

const directory = join(
	resolve(import.meta.dir, '..'),
	'src',
	'components',
	'discovery-water',
)
for (const [name, seed] of [
	['water-cells-a.webp', 11],
	['water-cells-b.webp', 97],
] as const) {
	const target = join(directory, name)
	const { size } = await sharp(cells(seed), {
		raw: { width: SIDE, height: SIDE, channels: 4 },
	})
		.webp({ quality: 70 })
		.toFile(target)
	console.log(`wrote ${target} (${size} bytes)`)
}

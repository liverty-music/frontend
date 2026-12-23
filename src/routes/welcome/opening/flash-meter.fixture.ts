/**
 * Measures how much of a film flashes, as WCAG 2.2 success criterion 2.3.1
 * defines a general flash: a pair of opposing changes in relative luminance of
 * 10% or more of the maximum, where the darker one is below 0.80.
 */

const COLUMNS = 16
const ROWS = 12
const PICTURES_PER_SECOND = 30
/** A change this large, from or to a luminance below `DARK`, counts. */
const CHANGE = 0.1
const DARK = 0.8
/** Three flashes are allowed within a second: six opposing changes. */
const ALLOWED_CHANGES = 6

/** What of the picture may flash more than that. */
export const FLASH_LIMIT = 0.25

/** Reduces pictures to a coarse grid of relative luminance. */
class LuminanceGrid {
	private readonly ctx: CanvasRenderingContext2D

	constructor() {
		const canvas = document.createElement('canvas')
		canvas.width = COLUMNS
		canvas.height = ROWS
		const ctx = canvas.getContext('2d', { willReadFrequently: true })
		if (!ctx) throw new Error('2d canvas unavailable')
		ctx.imageSmoothingQuality = 'high'
		this.ctx = ctx
	}

	public of(picture: HTMLCanvasElement): number[] {
		this.ctx.drawImage(picture, 0, 0, COLUMNS, ROWS)
		const { data } = this.ctx.getImageData(0, 0, COLUMNS, ROWS)
		return Array.from(
			{ length: COLUMNS * ROWS },
			(_, i) =>
				0.2126 * linear(data[i * 4]) +
				0.7152 * linear(data[i * 4 + 1]) +
				0.0722 * linear(data[i * 4 + 2]),
		)
	}
}

const linear = (byte: number): number => {
	const v = byte / 255
	return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
}

/** The pictures at which the luminance of one cell turned around. */
function changesOf(luminances: readonly number[]): number[] {
	const changes: number[] = []
	let direction = 0
	let low = luminances[0]
	let high = luminances[0]
	luminances.forEach((v, i) => {
		low = Math.min(low, v)
		high = Math.max(high, v)
		if (direction <= 0 && v - low >= CHANGE && low < DARK) {
			changes.push(i)
			direction = 1
			low = high = v
		} else if (direction >= 0 && high - v >= CHANGE && v < DARK) {
			changes.push(i)
			direction = -1
			low = high = v
		}
	})
	return changes
}

export interface Flashing {
	/** The largest share of the picture that flashes too often in any second. */
	readonly share: number
	/** When that second begins. */
	readonly from: number
}

/**
 * Plays a film from `start` to `end` seconds, one picture every 1/30 s
 * whatever the machine's speed, and finds its worst second.
 */
export function measureFlashing(
	draw: (time: number) => HTMLCanvasElement,
	start: number,
	end: number,
): Flashing {
	const grid = new LuminanceGrid()
	const pictures = Array.from(
		{ length: Math.ceil((end - start) * PICTURES_PER_SECOND) },
		(_, i) => grid.of(draw(start + i / PICTURES_PER_SECOND)),
	)
	const changes = Array.from({ length: COLUMNS * ROWS }, (_, cell) =>
		changesOf(pictures.map((picture) => picture[cell])),
	)
	let worst: Flashing = { share: 0, from: start }
	for (let i = 0; i <= pictures.length - PICTURES_PER_SECOND; i++) {
		const flashing = changes.filter(
			(at) =>
				at.filter((n) => n >= i && n < i + PICTURES_PER_SECOND).length >
				ALLOWED_CHANGES,
		).length
		const share = flashing / changes.length
		if (share > worst.share) {
			worst = { share, from: start + i / PICTURES_PER_SECOND }
		}
	}
	return worst
}

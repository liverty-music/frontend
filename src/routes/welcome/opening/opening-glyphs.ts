import type { TextMeter } from './opening-stage'

/** The letters of the name and the B that falls out. */
const LETTERS = 'LIVERTYMUSCB'
/** The size the letters are drawn at, and the space around them, in em. */
const EM = 170
const PADDING = 0.29
const METER_SIZE = 200

const FACE = 'Righteous'
/** How long the opening waits for the face before it stays with the text. */
const FACE_TIMEOUT_MS = 3000

/** Waits for the face the letters are drawn from; rejects when it stays away. */
export async function loadFace(): Promise<void> {
	let timer: ReturnType<typeof setTimeout> | undefined
	const late = new Promise<never>((_, reject) => {
		timer = setTimeout(
			() => reject(new Error(`${FACE} did not load within 3 seconds`)),
			FACE_TIMEOUT_MS,
		)
	})
	try {
		const faces = await Promise.race([
			document.fonts.load(`100px ${FACE}`, 'LIVERTY MUSIC'),
			late,
		])
		if (faces.length === 0) throw new Error(`${FACE} is not declared`)
	} finally {
		clearTimeout(timer)
	}
}

/** The letters as distance fields, one channel of floats each. */
export interface GlyphSheet {
	readonly width: number
	readonly height: number
	/** The size of one letter's cell, in em. */
	readonly cell: readonly [width: number, height: number]
	/** Distances to the outline in em, negative inside, by letter. */
	readonly distances: ReadonlyMap<string, Float32Array>
}

/** Measures and draws the letters with a 2D canvas. */
export class GlyphPainter implements TextMeter {
	private readonly canvas = document.createElement('canvas')
	private readonly ctx: CanvasRenderingContext2D
	public readonly capHeight: number

	constructor() {
		const ctx = this.canvas.getContext('2d', { willReadFrequently: true })
		if (!ctx) throw new Error('2d canvas unavailable')
		this.ctx = ctx
		ctx.font = `${METER_SIZE}px ${FACE}`
		this.capHeight = ctx.measureText('E').actualBoundingBoxAscent / METER_SIZE
	}

	public advance(text: string): number {
		this.ctx.font = `${METER_SIZE}px ${FACE}`
		return this.ctx.measureText(text).width / METER_SIZE
	}

	public ink(text: string): { left: number; width: number } {
		this.ctx.font = `${METER_SIZE}px ${FACE}`
		const m = this.ctx.measureText(text)
		return {
			left: m.actualBoundingBoxLeft / METER_SIZE,
			width: (m.actualBoundingBoxLeft + m.actualBoundingBoxRight) / METER_SIZE,
		}
	}

	/** Every letter, stretched upwards by `stretch`. */
	public paint(stretch: number): GlyphSheet {
		const { canvas, ctx, capHeight } = this
		ctx.font = `${EM}px ${FACE}`
		const widest = Math.max(
			...[...LETTERS].map((glyph) => ctx.measureText(glyph).width),
		)
		const width = Math.ceil(widest + 2 * PADDING * EM)
		const height = Math.ceil((capHeight * stretch + 2 * PADDING) * EM)
		canvas.width = width
		canvas.height = height
		const distances = new Map<string, Float32Array>()
		for (const glyph of `${LETTERS}×`) {
			ctx.setTransform(1, 0, 0, 1, 0, 0)
			ctx.clearRect(0, 0, width, height)
			ctx.fillStyle = ctx.strokeStyle = '#000'
			if (glyph === '×') {
				// Two strokes: the face's own × is too thin beside the words.
				const reach = EM * 0.27
				ctx.lineWidth = EM * 0.17
				ctx.beginPath()
				ctx.moveTo(width / 2 - reach, height / 2 - reach)
				ctx.lineTo(width / 2 + reach, height / 2 + reach)
				ctx.moveTo(width / 2 + reach, height / 2 - reach)
				ctx.lineTo(width / 2 - reach, height / 2 + reach)
				ctx.stroke()
			} else {
				ctx.setTransform(
					1,
					0,
					0,
					stretch,
					width / 2,
					height / 2 + (capHeight * EM * stretch) / 2,
				)
				ctx.font = `${EM}px ${FACE}`
				ctx.fillText(glyph, -ctx.measureText(glyph).width / 2, 0)
			}
			distances.set(
				glyph,
				distanceField(ctx.getImageData(0, 0, width, height), 1 / EM),
			)
		}
		return {
			width,
			height,
			cell: [width / EM, height / EM],
			distances,
		}
	}
}

/**
 * The signed distance of every pixel to the outline of the drawing, times
 * `scale`: the exact Euclidean distance transform of Felzenszwalb and
 * Huttenlocher, once for the outside and once for the inside, which follows
 * the antialiased edge.
 */
export function distanceField(image: ImageData, scale: number): Float32Array {
	const { width, height, data } = image
	const size = width * height
	const outside = new Float64Array(size)
	const inside = new Float64Array(size)
	for (let i = 0; i < size; i++) {
		const alpha = data[i * 4 + 3] / 255
		if (alpha === 1) inside[i] = FAR
		else if (alpha === 0) outside[i] = FAR
		else {
			const d = 0.5 - alpha
			outside[i] = d > 0 ? d * d : 0
			inside[i] = d < 0 ? d * d : 0
		}
	}
	const longest = Math.max(width, height)
	const scratch: Scratch = {
		parabolas: new Uint16Array(longest),
		borders: new Float64Array(longest + 1),
		values: new Float64Array(longest),
	}
	for (const field of [outside, inside]) {
		for (let x = 0; x < width; x++) {
			squaredDistances(field, x, width, height, scratch)
		}
		for (let y = 0; y < height; y++) {
			squaredDistances(field, y * width, 1, width, scratch)
		}
	}
	const distances = new Float32Array(size)
	for (let i = 0; i < size; i++) {
		distances[i] = (Math.sqrt(outside[i]) - Math.sqrt(inside[i])) * scale
	}
	return distances
}

const FAR = 1e20

interface Scratch {
	readonly parabolas: Uint16Array
	readonly borders: Float64Array
	readonly values: Float64Array
}

/** The transform of one row or column, in place: the lower envelope of parabolas. */
function squaredDistances(
	field: Float64Array,
	offset: number,
	stride: number,
	length: number,
	{ parabolas, borders, values }: Scratch,
): void {
	let k = 0
	parabolas[0] = 0
	borders[0] = -FAR
	borders[1] = FAR
	for (let q = 0; q < length; q++) values[q] = field[offset + q * stride]
	for (let q = 1; q < length; q++) {
		let s: number
		do {
			const r = parabolas[k]
			s = (values[q] - values[r] + q * q - r * r) / (q - r) / 2
		} while (s <= borders[k] && --k > -1)
		k++
		parabolas[k] = q
		borders[k] = s
		borders[k + 1] = FAR
	}
	for (let q = 0, j = 0; q < length; q++) {
		while (borders[j + 1] < q) j++
		const r = parabolas[j]
		field[offset + q * stride] = values[r] + (q - r) * (q - r)
	}
}

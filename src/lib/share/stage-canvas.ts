/**
 * What every shared image is drawn with: the stage it stands on (dusk sky,
 * lamps, crowd) and its text. Ported from the approved samples (OpenSpec change
 * `share-tier-list-and-live-lineup`, `references/samples.html`), whose layout,
 * colours and random scenery the images reproduce; the numbers are the
 * samples' own.
 */
// The display face of the images' Latin text.
import '@fontsource/anton/400.css'

export const IMAGE_WIDTH = 1080
export const IMAGE_HEIGHT = 1350

/** The app's address as every image carries it. */
export const IMAGE_ADDRESS = 'liverty-music.app'

export const JP_FAMILY =
	'"Noto Sans JP","Hiragino Sans","Yu Gothic UI",sans-serif'

/** The smallest type an artist's name is drawn in. */
export const MIN_NAME_PX = 24

/** A bold Japanese face of `px`. */
export function jp(weight: 700 | 900, px: number): string {
	return `${weight} ${px}px ${JP_FAMILY}`
}

/** The condensed Latin face of `px`. */
export function latin(px: number): string {
	return `400 ${px}px Anton,sans-serif`
}

/** The face an artist's name is drawn in: Latin names in the condensed one. */
export function nameFace(name: string, px: number): string {
	// biome-ignore lint/suspicious/noControlCharactersInRegex: "all ASCII" is the test.
	return /^[\x00-\x7f]+$/.test(name) ? latin(px) : jp(900, px)
}

export function say(
	ctx: CanvasRenderingContext2D,
	text: string,
	x: number,
	y: number,
	font: string,
	color: string,
	align: CanvasTextAlign = 'left',
): void {
	ctx.font = font
	ctx.fillStyle = color
	ctx.textAlign = align
	ctx.fillText(text, x, y)
}

/**
 * Set `ctx.font` to the largest face, from `px` down in steps of 2 to no less
 * than `floor`, in which `text` is no wider than `max`, and return the text to
 * draw: `text`, or its start and an ellipsis when it is too wide at the floor.
 */
export function fitText(
	ctx: CanvasRenderingContext2D,
	text: string,
	max: number,
	px: number,
	face: (px: number) => string,
	floor: number,
): string {
	let size = Math.max(px, floor)
	do {
		ctx.font = face(size)
		size -= 2
	} while (ctx.measureText(text).width > max && size >= floor)
	if (ctx.measureText(text).width <= max) return text
	ctx.font = face(floor)
	const chars = [...text]
	while (
		chars.length > 1 &&
		ctx.measureText(`${chars.join('')}…`).width > max
	) {
		chars.pop()
	}
	return `${chars.join('').trimEnd()}…`
}

/** A repeatable random sequence, so the scenery is the same every time. */
function random(seed: number): () => number {
	let state = seed
	return () => {
		state = (state * 16807) % 2147483647
		return state / 2147483647
	}
}

/** The dusk sky and its lamps. `stops` are the sky's colours from the top. */
export function drawStage(
	ctx: CanvasRenderingContext2D,
	seed: number,
	stops: readonly string[],
): void {
	const r = random(seed)
	const sky = ctx.createLinearGradient(0, 0, 0, IMAGE_HEIGHT)
	for (const [i, stop] of stops.entries()) {
		sky.addColorStop(i / (stops.length - 1), stop)
	}
	ctx.fillStyle = sky
	ctx.fillRect(0, 0, IMAGE_WIDTH, IMAGE_HEIGHT)
	ctx.globalCompositeOperation = 'lighter'
	for (let i = 0; i < 9; i++) {
		const x = 60 + i * 120
		const to = x + (r() - 0.5) * 1100
		const w = 60 + r() * 150
		const beam = ctx.createLinearGradient(x, 0, to, IMAGE_HEIGHT * 0.9)
		beam.addColorStop(0, `hsl(${280 + r() * 130} 95% 60% / .22)`)
		beam.addColorStop(1, 'hsl(300 90% 50% / 0)')
		ctx.fillStyle = beam
		ctx.beginPath()
		ctx.moveTo(x - 6, -10)
		ctx.lineTo(x + 6, -10)
		ctx.lineTo(to + w, IMAGE_HEIGHT * 0.92)
		ctx.lineTo(to - w, IMAGE_HEIGHT * 0.92)
		ctx.fill()
	}
	for (let i = 0; i < 70; i++) {
		ctx.fillStyle = `hsl(${30 + r() * 320} 100% 75% / ${0.15 + r() * 0.5})`
		ctx.beginPath()
		ctx.arc(r() * IMAGE_WIDTH, r() * IMAGE_HEIGHT * 0.85, 1 + r() * 3.5, 0, 7)
		ctx.fill()
	}
	ctx.globalCompositeOperation = 'source-over'
}

/** Three rows of heads and raised arms from `top` down. */
export function drawCrowd(
	ctx: CanvasRenderingContext2D,
	seed: number,
	top: number,
): void {
	const r = random(seed)
	const rows: [y: number, size: number, color: string][] = [
		[top, 30, '#3a0b3f'],
		[top + 45, 40, '#22072c'],
		[top + 100, 54, '#0d0314'],
	]
	for (const [y, size, color] of rows) {
		ctx.fillStyle = color
		ctx.strokeStyle = color
		ctx.lineCap = 'round'
		for (let x = -20; x < IMAGE_WIDTH + 40; x += size * 1.55) {
			const px = x + (r() - 0.5) * 14
			const py = y + r() * 22
			ctx.beginPath()
			ctx.arc(px, py, size * 0.52, 0, 7)
			ctx.fill()
			ctx.beginPath()
			ctx.roundRect(
				px - size * 0.85,
				py + size * 0.45,
				size * 1.7,
				300,
				size * 0.6,
			)
			ctx.fill()
			if (r() > 0.45) {
				ctx.lineWidth = size * 0.3
				const d = r() > 0.5 ? 1 : -1
				ctx.beginPath()
				ctx.moveTo(px + d * size * 0.7, py + size * 0.8)
				ctx.lineTo(px + d * size * (0.9 + r() * 0.3), py - size * 0.4)
				ctx.lineTo(
					px + d * size * (0.5 + r() * 0.7),
					py - size * (1.5 + r() * 0.8),
				)
				ctx.stroke()
			}
		}
	}
}

/** The line at the top: the app's name and the image's hashtag. */
export function drawBrand(
	ctx: CanvasRenderingContext2D,
	hashtag: string,
): void {
	say(ctx, 'LIVERTY MUSIC', 60, 84, latin(34), '#fff')
	say(ctx, hashtag, IMAGE_WIDTH - 60, 84, jp(700, 32), '#fff', 'right')
}

/** The line at the bottom: a question to whoever sees it, and the address. */
export function drawClosing(
	ctx: CanvasRenderingContext2D,
	question: string,
): void {
	const address = jp(700, 32)
	ctx.font = address
	const room = IMAGE_WIDTH - 144 - ctx.measureText(IMAGE_ADDRESS).width
	const fitted = fitText(ctx, question, room, 46, (px) => jp(900, px), 24)
	ctx.fillStyle = '#fff'
	ctx.textAlign = 'left'
	ctx.fillText(fitted, 60, IMAGE_HEIGHT - 48)
	say(
		ctx,
		IMAGE_ADDRESS,
		IMAGE_WIDTH - 60,
		IMAGE_HEIGHT - 50,
		address,
		'#fff',
		'right',
	)
}

/**
 * Draw one image as a PNG. A canvas does not wait for web fonts, so the faces
 * are loaded first, for the characters the image draws (Japanese faces come in
 * ranges). A face that cannot be loaded (offline) is drawn with the device's
 * own.
 */
export async function renderImage(
	text: string,
	draw: (ctx: CanvasRenderingContext2D) => void,
): Promise<Blob> {
	await Promise.allSettled(
		[latin(40), jp(700, 40), jp(900, 40)].map((font) =>
			document.fonts.load(font, text),
		),
	)
	const canvas = document.createElement('canvas')
	canvas.width = IMAGE_WIDTH
	canvas.height = IMAGE_HEIGHT
	const ctx = canvas.getContext('2d')
	if (!ctx) throw new Error('2d canvas unavailable')
	draw(ctx)
	return await new Promise<Blob>((resolve, reject) => {
		canvas.toBlob(
			(blob) => (blob ? resolve(blob) : reject(new Error('toBlob failed'))),
			'image/png',
		)
	})
}

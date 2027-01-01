// Draws the water behind Discovery's Artists view into one canvas, off the main
// thread: the rippling light, the shafts of light and the air bubbles (route/
// discovery "The Artists view looks like it is under water"). The values are
// the owner's (design `calm-artist-colours`, decision 7). The canvas has one
// pixel for each CSS px and is drawn 30 times a second: the light is soft.
import { shaftPivotX } from './shaft-pivot'
import cellsA from './water-cells-a.webp'
import cellsB from './water-cells-b.webp'

export interface WaterState {
	/** The canvas to draw in, sent once. */
	canvas?: OffscreenCanvas
	/** The box of the water, in CSS px; zero while it is not displayed. */
	width?: number
	height?: number
	/** Whether the water moves (the Animation switch). */
	moving?: boolean
}

/** What the worker tells the page. */
export interface WaterReport {
	/** The page shows the whole picture, the cell patterns included. */
	drawn?: true
	/** Whether the worker draws frame after frame now. */
	running?: boolean
	/** Why a part of the water is missing. */
	error?: string
}

const FRAME_MS = 1000 / 30
// The air bubbles: place across the width, height in the 800 px that repeat,
// radius, and the seconds the dot takes to rise those 800 px.
const DOTS = [
	[0.075, 20, 0.5, 89],
	[0.782, 332, 0.95, 89],
	[0.488, 645, 1.4, 89],
	[0.194, 197, 1.85, 89],
	[0.9, 509, 2.3, 89],
	[0.607, 62, 0.5, 89],
	[0.311, 124, 1.4, 53],
	[0.017, 436, 1.85, 53],
	[0.723, 749, 2.3, 53],
	[0.43, 301, 0.5, 53],
	[0.136, 614, 0.95, 53],
	[0.546, 228, 2.3, 36],
	[0.252, 541, 0.5, 36],
	[0.959, 93, 0.95, 36],
	[0.665, 405, 1.4, 36],
	[0.371, 718, 1.85, 36],
] as const
// The shafts of light: x at a width of 412 px, size, light, and the seconds of
// one sway and of one glint.
const SHAFTS = [
	[40, 0.9, 0.14, 15, 7.5],
	[150, 0.55, 0.18, 18.5, 9.2],
	[250, 1.2, 0.126, 24, 12],
	[345, 0.7, 0.168, 16.5, 8.3],
] as const

let canvas: OffscreenCanvas
let g: OffscreenCanvasRenderingContext2D
let patternA: CanvasPattern | null = null
let patternB: CanvasPattern | null = null
let fade: CanvasGradient
let shaft: OffscreenCanvas
let width = 0
let height = 0
let moving = true
let elapsed = 0
let last = 0
let drawn = 0
let frame = 0
let reported = false

const report = (message: WaterReport) => self.postMessage(message)

/** 0 to 1 and back, once in `2 × seconds`, eased at both ends. */
const swing = (t: number, seconds: number) =>
	(1 - Math.cos((Math.PI * t) / seconds)) / 2

function paintShaft(): OffscreenCanvas {
	const c = new OffscreenCanvas(150, 860)
	const s = c.getContext('2d') as OffscreenCanvasRenderingContext2D
	const across = s.createLinearGradient(0, 0, 150, 0)
	across.addColorStop(0, 'rgb(170 225 255 / 0%)')
	across.addColorStop(0.5, 'rgb(170 225 255 / 90%)')
	across.addColorStop(1, 'rgb(170 225 255 / 0%)')
	s.fillStyle = across
	s.fillRect(0, 0, 150, 860)
	s.globalCompositeOperation = 'destination-in'
	const down = s.createLinearGradient(0, 0, 0, 860)
	down.addColorStop(0, 'rgb(0 0 0 / 100%)')
	down.addColorStop(0.6, 'rgb(0 0 0 / 35%)')
	down.addColorStop(1, 'rgb(0 0 0 / 0%)')
	s.fillStyle = down
	s.fillRect(0, 0, 150, 860)
	return c
}

/** One cell pattern, `size` px to a tile, slid by (x, y). */
function fillPattern(
	pattern: CanvasPattern,
	size: number,
	x: number,
	y: number,
) {
	pattern.setTransform(new DOMMatrix().translate(x, y).scale(size / 128))
	g.fillStyle = pattern
	g.fillRect(0, 0, width, height)
}

/**
 * Report the whole picture once the page shows it. A frame reaches the page's
 * canvas after the task that draws it, and a message can arrive before it: the
 * second frame from now starts only after this one was handed over.
 */
function reportOnceShown(): void {
	requestAnimationFrame(() =>
		requestAnimationFrame(() => report({ drawn: true })),
	)
}

function draw(t: number): void {
	g.globalCompositeOperation = 'source-over'
	g.globalAlpha = 1
	g.clearRect(0, 0, width, height)
	if (patternA && patternB) {
		// Light shows where the lines of the two patterns cross, faded downwards.
		fillPattern(patternB, 269, ((t / 24) * 269) % 269, 0)
		g.globalCompositeOperation = 'destination-in'
		const a = -(((t / 45) * 211) % 211)
		fillPattern(patternA, 211, a, a)
		g.fillStyle = fade
		g.fillRect(0, 0, width, height)
		g.globalCompositeOperation = 'source-over'
		if (!reported) {
			reported = true
			reportOnceShown()
		}
	}
	for (const [x, size, light, sway, glint] of SHAFTS) {
		g.save()
		g.translate(shaftPivotX(x, size, width), -60)
		g.rotate(((9.7 + 3.5 * swing(t, sway)) * Math.PI) / 180)
		g.globalAlpha = light * (0.55 + 0.9 * swing(t, glint))
		g.drawImage(shaft, -75 * size, 0, 150 * size, 860)
		g.restore()
	}
	g.fillStyle = 'rgb(203 236 255)'
	for (const [x, y, r, rise] of DOTS) {
		const at = (((y - (t * 800) / rise) % 800) + 800) % 800
		for (let py = at; py < height; py += 800) {
			const mask = Math.min(
				1,
				py / (0.18 * height),
				(height - py) / (0.08 * height),
			)
			g.globalAlpha = 0.48 * Math.max(0, mask)
			g.beginPath()
			g.arc(x * width, py, r + 0.45, 0, Math.PI * 2)
			g.fill()
		}
	}
}

function tick(now: number): void {
	frame = requestAnimationFrame(tick)
	if (now - drawn < FRAME_MS - 4) return
	drawn = now
	elapsed += Math.min(100, now - last) / 1000
	last = now
	draw(elapsed)
}

/** Draw once, and keep drawing while the water moves and has a box. */
function restart(): void {
	cancelAnimationFrame(frame)
	frame = 0
	const running = moving && width > 0 && height > 0
	if (width && height) draw(elapsed)
	if (running) {
		last = drawn = performance.now()
		frame = requestAnimationFrame(tick)
	}
	report({ running })
}

function resize(): void {
	canvas.width = width
	canvas.height = height
	fade = g.createLinearGradient(0, 0, 0, height)
	fade.addColorStop(0, 'rgb(0 0 0 / 36%)')
	fade.addColorStop(0.55, 'rgb(0 0 0 / 16.2%)')
	fade.addColorStop(1, 'rgb(0 0 0 / 2.9%)')
}

async function loadPatterns(): Promise<void> {
	const [a, b] = await Promise.all(
		[cellsA, cellsB].map(async (url) =>
			createImageBitmap(await (await fetch(url)).blob()),
		),
	)
	patternA = g.createPattern(a, 'repeat')
	patternB = g.createPattern(b, 'repeat')
	restart()
}

self.onmessage = ({ data }: MessageEvent<WaterState>) => {
	if (data.canvas) {
		canvas = data.canvas
		g = canvas.getContext('2d') as OffscreenCanvasRenderingContext2D
		shaft = paintShaft()
		loadPatterns().catch((error: unknown) => report({ error: String(error) }))
	}
	if (data.moving !== undefined) moving = data.moving
	if (data.width !== undefined && data.height !== undefined) {
		width = Math.round(data.width)
		height = Math.round(data.height)
		if (width && height) resize()
	}
	restart()
}

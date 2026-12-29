// Pure layout and painting of a bubble, shared by the canvas (bodies drawn
// before their sprite, and main-thread sprites) and the sprite worker. No Aurelia or DOM import: the
// worker loads this module too.
import {
	ARTIST_COLORS,
	artistColor,
	artistHue,
} from '../../adapter/view/artist-colors'
import { drawHaloText } from '../../lib/share/halo-text'
import { computeLabelLayout, type LabelLayout } from './label-layout'

/** A 2D context on a page canvas or on an OffscreenCanvas. */
export type Paint2D =
	CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D

// A label's layout measures at one size and scales, so text is measured and
// drawn with advances in proportion to the font size. Without this, Chromium on
// Linux rounds them to whole pixels at the drawn size, which drew a line up to
// 7% wider than its place.
const PROPORTIONAL_TEXT: CanvasTextRendering = 'geometricPrecision'

// The film's stops, as shares of its reach from the centre (design
// `calm-artist-colours`, decision 5). The film reaches a little past the
// bubble's radius and fades out there, so it has no line at its edge.
const FILM_REACH = 1.09
const FILM_STOPS = [
	[0, 'bubble-film-centre'],
	[0.45, 'bubble-film-inner'],
	[0.76, 'bubble-film-body'],
	[0.86, 'bubble-film-edge'],
	[0.94, 'bubble-film-fade'],
] as const

type FilmUse = (typeof FILM_STOPS)[number][1]

/**
 * A film centred on (`x`, `y`) for a bubble of radius `r`, the same in every
 * direction: `colorAt` gives the colour of a stop, at the stop's own alpha or
 * at `alpha`.
 */
function paintFilm(
	ctx: Paint2D,
	x: number,
	y: number,
	r: number,
	colorAt: (use: FilmUse, alpha?: number) => string,
): void {
	const reach = r * FILM_REACH
	const grad = ctx.createRadialGradient(x, y, 0, x, y, reach)
	for (const [offset, use] of FILM_STOPS)
		grad.addColorStop(offset, colorAt(use))
	grad.addColorStop(1, colorAt('bubble-film-fade', 0))
	ctx.fillStyle = grad
	ctx.beginPath()
	ctx.arc(x, y, reach, 0, Math.PI * 2)
	ctx.fill()
}

/** An artist bubble's body at (`x`, `y`) with radius `r`, in the artist's hue. */
export function paintBubbleBody(
	ctx: Paint2D,
	x: number,
	y: number,
	r: number,
	hue: number,
): void {
	paintFilm(ctx, x, y, r, (use, alpha) => artistColor(use, hue, alpha))
}

/**
 * A bubble's glow at its centre (0, 0): a soft radial falloff in the bubble's
 * colour that reaches 1.6 times its radius.
 */
export function paintGlow(ctx: Paint2D, r: number, hue: number): void {
	const reach = r * 1.6
	const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, reach)
	grad.addColorStop(0, artistColor('bubble-glow', hue))
	grad.addColorStop(0.5, artistColor('bubble-glow', hue, 0.25))
	grad.addColorStop(1, artistColor('bubble-glow', hue, 0))
	ctx.fillStyle = grad
	ctx.beginPath()
	ctx.arc(0, 0, reach, 0, Math.PI * 2)
	ctx.fill()
}

/** A ghost placeholder's body: the same film in its own violet. */
export function paintGhostBody(
	ctx: Paint2D,
	x: number,
	y: number,
	r: number,
): void {
	paintFilm(ctx, x, y, r, (use, alpha) => {
		const opacity = alpha ?? ARTIST_COLORS[use].a / 100
		return `hsla(260, 40%, 65%, ${opacity})`
	})
}

/**
 * A bubble's label, centered on (`cx`, `cy`) in the context's current
 * transform. The layout already keeps every line inside the bubble, so the text
 * is drawn at its own width.
 */
export function paintLabel(
	ctx: Paint2D,
	layout: LabelLayout,
	cx: number,
	cy: number,
	hue: number,
): void {
	ctx.textAlign = 'center'
	ctx.textBaseline = 'middle'
	ctx.textRendering = PROPORTIONAL_TEXT
	ctx.font = layout.font
	const { lines, lineHeight } = layout
	for (let i = 0; i < lines.length; i++) {
		const offsetY = lineHeight * (i - (lines.length - 1) / 2)
		// White with the halo, as on the artist cards (design-tokens "White text on
		// artist cards carries a dark halo").
		drawHaloText(ctx, lines[i], cx, cy + offsetY, hue)
	}
}

// -- Sprites -------------------------------------------------------------------

/**
 * What a sprite shows: an artist body, a ghost body, an artist name, or the
 * glow a bubble bleeds in from (baked once per colour, then pasted with an
 * alpha and a scale, so no blur filter runs per frame).
 */
export type SpriteKind = 'body' | 'ghost' | 'label' | 'glow'

/** One sprite to paint, sent from the canvas to whoever paints it. */
export interface SpriteRequest {
	key: string
	kind: SpriteKind
	/** The artist name (labels only). */
	name: string
	/** The bubble's full radius in CSS px. */
	radius: number
	/** The artist hue (artist bodies only). */
	hue: number
	/** Device pixels per CSS px the sprite is painted at. */
	dpr: number
	/**
	 * The cache generation the request belongs to. A result from an older
	 * generation (the cache was cleared meanwhile) is discarded.
	 */
	gen: number
}

/**
 * Half the side of a sprite in CSS px. A body leaves room for its film, which
 * fades out past the radius; a label leaves room for its halo, whose soft shadow
 * reaches 0.6 of the font size past the ends of the longest line (at most 0.85
 * of the radius from the centre).
 */
export function spriteHalf(kind: SpriteKind, radius: number): number {
	return kind === 'label' ? radius * 1.4 : radius * 1.6
}

/** The cache key of a sprite: its kind, look and full radius. */
export function spriteKey(
	kind: SpriteKind,
	radius: number,
	nameOrHue: string | number = '',
): string {
	return `${kind}|${radius}|${nameOrHue}`
}

/**
 * Paint `req` into `ctx`, a context on a square canvas of
 * `ceil(2 * spriteHalf * dpr)` device pixels, centered. `measure` gives the
 * width of a text in a font, for the label layout.
 */
export function paintSprite(
	ctx: Paint2D,
	req: SpriteRequest,
	measure: (text: string, font: string) => number,
): void {
	const half = spriteHalf(req.kind, req.radius)
	ctx.setTransform(req.dpr, 0, 0, req.dpr, half * req.dpr, half * req.dpr)
	switch (req.kind) {
		case 'body':
			paintBubbleBody(ctx, 0, 0, req.radius, req.hue)
			break
		case 'ghost':
			paintGhostBody(ctx, 0, 0, req.radius)
			break
		case 'glow':
			paintGlow(ctx, req.radius, req.hue)
			break
		case 'label':
			paintLabel(
				ctx,
				computeLabelLayout(req.name, req.radius, measure),
				0,
				0,
				artistHue(req.name),
			)
			break
	}
}

/** The side, in device pixels, of the canvas a sprite is painted into. */
export function spritePixels(req: SpriteRequest): number {
	return Math.ceil(spriteHalf(req.kind, req.radius) * 2 * req.dpr)
}

/**
 * A measure function over `ctx` that switches the context's font only when it
 * changes.
 */
export function measureWith(
	ctx: Paint2D,
): (text: string, font: string) => number {
	ctx.textRendering = PROPORTIONAL_TEXT
	let current = ''
	return (text, font) => {
		if (current !== font) {
			ctx.font = font
			current = font
		}
		return ctx.measureText(text).width
	}
}

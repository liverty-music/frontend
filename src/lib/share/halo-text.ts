import { artistColor } from '../../adapter/view/artist-colors'

/**
 * Draws white text on an artist's colour with the halo of design-tokens
 * "White text on artist cards carries a dark halo": two tight passes, one soft
 * pass, then the plain fill.
 *
 * The CSS halo (`--artist-halo-shadow`) is 0.08em, 0.08em and 0.4em of blur.
 * Canvas `shadowBlur` is twice the standard deviation where CSS blur is the
 * radius, so each blur is doubled here (design.md decision 6).
 *
 * Set `ctx.font`, `textAlign` and `textBaseline` before the call; the font
 * size is read from `ctx.font` unless given. The shadow and fill settings are
 * restored afterwards.
 */
/** The size in px of the context's current font. */
export function fontPx(
	ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
): number {
	const px = /([\d.]+)px/.exec(ctx.font)?.[1]
	if (px === undefined) throw new Error(`No pixel size in the font ${ctx.font}`)
	return Number(px)
}

export function drawHaloText(
	ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
	text: string,
	x: number,
	y: number,
	hue: number,
	fontSize: number = fontPx(ctx),
	maxWidth?: number,
): void {
	const draw = () => {
		if (maxWidth === undefined) ctx.fillText(text, x, y)
		else ctx.fillText(text, x, y, maxWidth)
	}
	ctx.save()
	ctx.fillStyle = 'white'
	ctx.shadowOffsetX = 0
	ctx.shadowOffsetY = 0
	const tight = artistColor('halo', hue)
	for (let i = 0; i < 2; i++) {
		ctx.shadowColor = tight
		ctx.shadowBlur = 0.08 * fontSize * 2
		draw()
	}
	ctx.shadowColor = artistColor('halo-soft', hue)
	ctx.shadowBlur = 0.4 * fontSize * 2
	draw()
	ctx.shadowColor = 'transparent'
	ctx.shadowBlur = 0
	draw()
	ctx.restore()
}

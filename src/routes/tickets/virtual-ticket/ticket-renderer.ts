// Must come before any other PixiJS import; see ticket-art.ts.
import 'pixi.js/unsafe-eval'
import { Application, Rectangle } from 'pixi.js'

import { TicketArt, type TicketArtOptions } from './ticket-art'
import type { TicketLook } from './ticket-presets'
import { TicketSheet, type TicketSheetOptions } from './ticket-sheet'

export { sheetSupported } from './ticket-sheet'

/**
 * Draws one virtual ticket with WebGL. A ticket on screen has one renderer,
 * and so one WebGL context, whatever it draws:
 *
 * - the art alone, on a canvas under the front's DOM text; or
 * - after `drawSheet`, the whole ticket as a sheet that bends, on a canvas
 *   the ticket's DOM is inside.
 *
 * The renderer makes its canvas, the component puts it in the page, and
 * `destroy` takes it out again. A destroyed renderer's canvas can never draw
 * again (PixiJS loses its context), so it is not reused.
 *
 * This module pulls in PixiJS, so the component loads it lazily.
 */

export interface TicketRendererOptions extends TicketArtOptions {
	/** Draw one still frame per change instead of animating. */
	readonly still: boolean
	/** Device pixels per CSS pixel of the drawing. */
	readonly resolution: number
	/** Called every frame with the smoothed tilt, each axis in -1..1. */
	readonly onTilt?: (x: number, y: number) => void
}

export type SheetLayout = Pick<
	TicketSheetOptions,
	'front' | 'back' | 'width' | 'height' | 'margin' | 'outline'
>

/** Seconds without input before the ticket starts to sway by itself. */
const IDLE_AFTER = 1.6

export class TicketRenderer {
	private readonly art: TicketArt
	private sheet: TicketSheet | null = null
	private look: TicketLook
	private paper: number
	private width = 1
	private height = 1
	private tiltX = 0
	private tiltY = 0
	private targetX = 0
	private targetY = 0
	private sinceInput = IDLE_AFTER
	private seconds = 0
	private destroyed = false

	private constructor(
		private readonly app: Application,
		private readonly options: TicketRendererOptions,
	) {
		this.look = options.look
		this.paper = options.paper
		this.art = new TicketArt(options)
		app.stage.addChild(this.art.view)
		// Frames are drawn by `draw`, which a sheet needs to do in two passes.
		app.ticker.remove(app.render, app)
		app.ticker.add((ticker) => this.tick(ticker.deltaMS / 1000))
	}

	/** Rejects when WebGL is unavailable; the ticket then stays plain DOM. */
	public static async create(
		options: TicketRendererOptions,
	): Promise<TicketRenderer> {
		const app = new Application()
		await app.init({
			width: 1,
			height: 1,
			backgroundAlpha: 0,
			antialias: true,
			autoDensity: true,
			resolution: options.resolution,
			preference: 'webgl',
			autoStart: !options.still,
		})
		try {
			// The component takes the pointer itself. PixiJS's own listeners set
			// `touch-action: none` on the canvas, which covers the whole ticket, so a
			// swipe on it would neither scroll nor close the sheet.
			app.renderer.events.setTargetElement(null as unknown as HTMLElement)
			return new TicketRenderer(app, options)
		} catch (err) {
			// Nobody gets a renderer to destroy: give the context back here.
			release(app)
			throw err
		}
	}

	/** The canvas the ticket is drawn on, for the component to put in the page. */
	public get canvas(): HTMLCanvasElement {
		return this.app.canvas
	}

	/**
	 * From now on, draw the whole ticket as a sheet. The two sides must
	 * already be inside `canvas`. Throws when the browser cannot, and the
	 * renderer then goes on drawing the art alone.
	 */
	public drawSheet(layout: SheetLayout): void {
		const { width, height, margin } = layout
		this.app.renderer.resize(width + margin * 2, height + margin * 2)
		this.width = width
		this.height = height
		this.art.layout(width, height)
		this.app.stage.removeChild(this.art.view)
		try {
			this.sheet = new TicketSheet(this.art, {
				...layout,
				canvas: this.canvas,
				look: this.look,
				resolution: this.options.resolution,
			})
		} catch (err) {
			this.app.stage.addChild(this.art.view)
			throw err
		}
		this.app.stage.addChild(this.sheet.view)
	}

	/**
	 * Lay the art out for a ticket of this size in CSS pixels. A sheet keeps
	 * the size it was made at: the ticket is laid out at one design size.
	 */
	public resize(width: number, height: number): void {
		if (this.destroyed || this.sheet || width < 1 || height < 1) return
		this.width = width
		this.height = height
		this.app.renderer.resize(width, height)
		this.art.layout(width, height)
		this.drawStill()
	}

	/** Switch to another preset: its grading, its foil and its paper. */
	public setLook(look: TicketLook, paper: number): void {
		if (this.destroyed) return
		this.look = look
		this.paper = paper
		this.art.setLook(look, paper)
		this.sheet?.setLook(look)
		this.drawStill()
	}

	/** Draw this image as the cover, or the hue backdrop when null. */
	public setCover(image: HTMLImageElement | null): void {
		if (this.destroyed) return
		this.art.setCover(image)
		this.drawStill()
	}

	/** Tilt towards this pose, each axis in -1..1 (pointer or device motion). */
	public tiltTo(x: number, y: number): void {
		this.targetX = clamp(x)
		this.targetY = clamp(y)
		this.sinceInput = 0
		this.drawStill()
	}

	/** Let the ticket sway by itself again. */
	public release(): void {
		this.sinceInput = IDLE_AFTER
	}

	/** A sheet turns to show its back (true) or its front (false). */
	public showBack(back: boolean): void {
		this.sheet?.showBack(back)
	}

	/**
	 * The stamp has landed at this point of the front (0-1 on each axis). The
	 * burst runs through the whole sheet, or through the art alone.
	 */
	public impact(x: number, y: number): void {
		if (this.destroyed || this.options.still) return
		if (this.sheet) this.sheet.impact(x, y)
		else this.art.impact(x, y)
	}

	/**
	 * The art and paper as one still picture of this size in CSS pixels, at
	 * `scale` device pixels per CSS pixel, posed at `tilt`. It is drawn from
	 * an art of its own, so what is on screen does not change.
	 */
	public snapshotArt(picture: {
		width: number
		height: number
		scale: number
		tilt: readonly [number, number]
		cover: HTMLImageElement | null
	}): HTMLCanvasElement {
		const { width, height, scale, tilt, cover } = picture
		const art = new TicketArt({
			...this.options,
			look: this.look,
			paper: this.paper,
		})
		try {
			art.layout(width, height)
			art.setCover(cover)
			art.pose(tilt[0], tilt[1], 0)
			return this.app.renderer.extract.canvas({
				target: art.view,
				frame: new Rectangle(0, 0, width, height),
				resolution: scale,
				antialias: true,
			}) as HTMLCanvasElement
		} finally {
			art.destroy()
		}
	}

	/** Release the WebGL context and take the canvas out of the page. */
	public destroy(): void {
		if (this.destroyed) return
		this.destroyed = true
		this.sheet?.destroy(this.art)
		this.sheet?.view.removeFromParent()
		this.art.destroy()
		release(this.app)
	}

	private tick(dt: number): void {
		if (this.destroyed) return
		this.seconds += dt
		this.sinceInput += dt
		if (this.sinceInput >= IDLE_AFTER) {
			this.targetX = Math.sin(this.seconds * 0.7) * 0.55
			this.targetY = Math.cos(this.seconds * 0.5) * 0.4
		}
		const ease = 1 - Math.exp(-dt * 7)
		this.tiltX += (this.targetX - this.tiltX) * ease
		this.tiltY += (this.targetY - this.tiltY) * ease
		this.pose()
		this.art.step(dt)
		this.sheet?.step(dt, this.tiltX, this.tiltY, this.seconds)
		this.draw()
	}

	private pose(): void {
		if (this.width <= 1 || this.height <= 1) return
		this.art.pose(this.tiltX, this.tiltY, this.seconds)
		this.options.onTilt?.(this.tiltX, this.tiltY)
	}

	private draw(): void {
		if (this.sheet) {
			this.sheet.draw(this.app.renderer, () => this.app.render())
		} else {
			this.app.render()
		}
	}

	private drawStill(): void {
		if (!this.options.still || this.destroyed) return
		this.tiltX = this.targetX
		this.tiltY = this.targetY
		this.pose()
		this.draw()
	}
}

/**
 * Destroy the application, its canvas and its WebGL context.
 * `releaseGlobalResources`: the next ticket makes a new application, which
 * would otherwise be handed this one's pooled textures (PixiJS, "Lifecycle:
 * construct, init, render, destroy").
 */
function release(app: Application): void {
	app.destroy(
		{ removeView: true, releaseGlobalResources: true },
		{ children: true },
	)
}

function clamp(v: number): number {
	return Math.max(-1, Math.min(1, v))
}

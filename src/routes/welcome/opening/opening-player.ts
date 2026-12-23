import { OpeningClock } from './opening-clock'
import { readBrandLight } from './opening-colors'
import type { OpeningFilm } from './opening-film'
import { countTap, filmEnd, type Tap } from './opening-films'
import { loadFace } from './opening-glyphs'
import { OpeningRenderer } from './opening-renderer'
import { OpeningResolution } from './opening-resolution'

/** What the screen around the film hears from it. */
export interface OpeningEvents {
	/** The film's first picture is on the screen, also after a lost context. */
	drawn(): void
	/** LIVERTY MUSIC stands complete. */
	complete(): void
	/** The browser took the drawing away and may give it back. */
	lost(): void
	/** The film cannot be drawn, for good. */
	failed(cause: unknown): void
}

/** How the opening film is controlled from the screen around it. */
export interface OpeningPlayback {
	/** Plays the film from its start, or shows its finished name as a still picture. */
	play(film: OpeningFilm, still: boolean): void
	/** Holds the picture as it is. */
	pause(): void
	resume(): void
	/** Whether any of the opening is on the screen; out of sight it stands still. */
	setInView(inView: boolean): void
	/** How far the visitor has scrolled to Screen 1, 0 to 1: the picture recedes. */
	setScrolled(scrolled: number): void
	/** The pointer over the picture, -1 to 1 in both directions. */
	point(x: number, y: number): void
	/** A tap on the picture, in CSS pixels from its top left corner. */
	tap(x: number, y: number): void
	/** Stops everything and gives the WebGL context back. */
	dispose(): void
}

/** How long the browser gets to give a lost context back. */
const RESTORE_TIMEOUT_MS = 3000
/** The film's first moments do not count for the resolution, in seconds. */
const WARM_UP = 0.4
const RESIZE_SETTLES_MS = 80
/** The share of the way to the pointer the picture goes per 1/60 s. */
const POINTER_EASE = 0.06

/** Waits for the typeface and starts the renderer; rejects when either fails. */
export async function startOpeningPlayer(
	canvas: HTMLCanvasElement,
	events: OpeningEvents,
): Promise<OpeningPlayback> {
	await loadFace()
	return new OpeningPlayer(canvas, events)
}

/** Runs the opening film: its clock, its loop, and what makes it stand still. */
class OpeningPlayer implements OpeningPlayback {
	private readonly light = readBrandLight()
	private renderer: OpeningRenderer
	private readonly clock = new OpeningClock()
	private readonly resolution = new OpeningResolution()

	/** The film on the screen, once its first picture is drawn. */
	private showing: { film: OpeningFilm; still: boolean } | null = null
	/** The film asked for; the one on the screen stays until it is ready. */
	private wanted: { film: OpeningFilm; still: boolean } | null = null
	private completed = false

	private paused = false
	private inView = true
	/** The context is gone, until pictures can be drawn again. */
	private lost = false
	/** The browser has yet to give the context back. */
	private awaited = false
	private disposed = false

	private scrolled = 0
	private pointer: [number, number] = [0, 0]
	private pointerGoal: [number, number] = [0, 0]
	private lastTap: Tap | null = null

	private width = 0
	private height = 0

	private loopFrame: number | null = null
	private redrawFrame: number | null = null
	private lastPicture = 0
	/** The wall time of the picture on the screen. */
	private drawnAt = 0
	private resizeTimer: ReturnType<typeof setTimeout> | undefined
	private restoreTimer: ReturnType<typeof setTimeout> | undefined
	private cancelIdle: (() => void) | null = null
	private readonly resizeObserver = new ResizeObserver(() => this.onResize())

	constructor(
		private readonly canvas: HTMLCanvasElement,
		private readonly events: OpeningEvents,
	) {
		this.renderer = new OpeningRenderer(canvas, this.light)
		canvas.addEventListener('webglcontextlost', this.onLost)
		canvas.addEventListener('webglcontextrestored', this.onRestored)
		document.addEventListener('visibilitychange', this.onVisibility)
		this.resizeObserver.observe(canvas)
	}

	public play(film: OpeningFilm, still: boolean): void {
		this.wanted = { film, still }
		this.paused = false
		void this.begin()
	}

	public pause(): void {
		this.paused = true
		this.update()
	}

	public resume(): void {
		this.paused = false
		this.update()
	}

	public setInView(inView: boolean): void {
		this.inView = inView
		this.update()
		// A picture that stands still missed the scroll that brought it back.
		if (inView) this.redraw()
	}

	public setScrolled(scrolled: number): void {
		if (scrolled === this.scrolled) return
		this.scrolled = scrolled
		this.redraw()
	}

	public point(x: number, y: number): void {
		this.pointerGoal = [x, y]
	}

	public tap(x: number, y: number): void {
		if (!this.showing || this.showing.still || this.paused) return
		const time = this.clock.time(performance.now())
		this.lastTap = countTap(this.showing.film, this.lastTap, { time, x, y })
	}

	public dispose(): void {
		this.disposed = true
		this.stopLoop()
		if (this.redrawFrame !== null) cancelAnimationFrame(this.redrawFrame)
		clearTimeout(this.resizeTimer)
		clearTimeout(this.restoreTimer)
		this.cancelIdle?.()
		this.resizeObserver.disconnect()
		this.canvas.removeEventListener('webglcontextlost', this.onLost)
		this.canvas.removeEventListener('webglcontextrestored', this.onRestored)
		document.removeEventListener('visibilitychange', this.onVisibility)
		this.renderer.dispose()
	}

	/** Puts the wanted film on the screen, as soon as its shader is ready. */
	private async begin(): Promise<void> {
		const { wanted, renderer } = this
		if (!wanted) return
		await this.guard(async () => {
			await renderer.ready(wanted.film)
			// Another film was chosen, or the context was lost, in the meantime.
			if (this.wanted !== wanted || this.renderer !== renderer) return
			// Without a size yet, the resize observer comes back here.
			if (this.lost || !this.measure()) return
			this.wanted = null
			this.stopLoop()
			this.showing = wanted
			this.completed = false
			this.lastTap = null
			this.pointer = [0, 0]
			this.pointerGoal = [0, 0]
			this.resolution.restart()
			this.layOut()
			this.clock.restart(0)
			this.clock.hold(0)
			this.draw()
			// The first picture uploads and compiles; the film starts after it.
			renderer.finish()
			this.events.drawn()
			if (wanted.still) this.complete()
			this.update()
		})
	}

	private get running(): boolean {
		return (
			this.showing !== null &&
			!this.showing.still &&
			!this.paused &&
			this.inView &&
			!this.lost &&
			!this.disposed &&
			!document.hidden
		)
	}

	/** Starts or stops the loop, and the clock with it, after a change. */
	private update(): void {
		if (!this.running) {
			this.stopLoop()
			return
		}
		if (this.loopFrame !== null) return
		const now = performance.now()
		this.clock.run(now)
		this.drawnAt = now
		this.lastPicture = now
		this.resolution.restart()
		this.loopFrame = requestAnimationFrame(this.loop)
	}

	private stopLoop(): void {
		if (this.loopFrame === null) return
		cancelAnimationFrame(this.loopFrame)
		this.loopFrame = null
		// At the last picture, so that drawing it again gives the same one.
		this.clock.hold(this.drawnAt)
	}

	private readonly loop = (now: number): void => {
		this.loopFrame = requestAnimationFrame(this.loop)
		void this.guard(() => {
			const interval = now - this.lastPicture
			this.lastPicture = now
			this.followPointer(interval)
			const time = this.clock.time(performance.now())
			// Before the picture: a new resolution clears what is on the screen.
			if (time > WARM_UP && this.resolution.drew(interval)) this.layOut()
			this.draw()
			// A film about to be replaced no longer tells that its name is complete.
			if (this.showing && !this.wanted && time >= filmEnd(this.showing.film)) {
				this.complete()
			}
		})
	}

	private followPointer(interval: number): void {
		const share = 1 - (1 - POINTER_EASE) ** ((interval * 60) / 1000)
		this.pointer = [
			this.pointer[0] + (this.pointerGoal[0] - this.pointer[0]) * share,
			this.pointer[1] + (this.pointerGoal[1] - this.pointer[1]) * share,
		]
	}

	private draw(): void {
		if (!this.showing || this.lost) return
		const { film, still } = this.showing
		this.drawnAt = performance.now()
		this.renderer.draw(film, this.clock.time(this.drawnAt), {
			still,
			scrolled: this.scrolled,
			tap: this.lastTap,
			pointer: still ? [0, 0] : this.pointer,
		})
	}

	/** Draws the picture that stands still once more, when no loop does. */
	private redraw(): void {
		if (this.loopFrame !== null || this.redrawFrame !== null) return
		this.redrawFrame = requestAnimationFrame(() => {
			this.redrawFrame = null
			if (this.loopFrame !== null || !this.inView) return
			void this.guard(() => this.draw())
		})
	}

	private complete(): void {
		if (this.completed) return
		this.completed = true
		this.events.complete()
		this.compileWhenIdle()
	}

	/** Prepares the other films one by one, while the browser has nothing to do. */
	private compileWhenIdle(): void {
		this.cancelIdle?.()
		this.cancelIdle = whenIdle(() => {
			this.cancelIdle = null
			const [next] = this.renderer.uncompiled()
			if (!next || this.lost) return
			void this.guard(async () => {
				await this.renderer.ready(next)
				if (!this.disposed) this.compileWhenIdle()
			})
		})
	}

	/** Reads the picture's size; false while it has none. */
	private measure(): boolean {
		this.width = this.canvas.clientWidth
		this.height = this.canvas.clientHeight
		return this.width > 0 && this.height > 0
	}

	private layOut(): void {
		if (!this.showing || this.lost) return
		this.renderer.resize(
			this.showing.film,
			this.width,
			this.height,
			this.resolution.scale,
		)
	}

	private onResize(): void {
		const { width, height } = this
		if (!this.showing) {
			if (this.wanted) void this.begin()
			return
		}
		if (
			this.canvas.clientWidth === width &&
			this.canvas.clientHeight === height
		)
			return
		clearTimeout(this.resizeTimer)
		this.resizeTimer = setTimeout(() => {
			void this.guard(() => {
				if (!this.measure()) return
				this.layOut()
				this.redraw()
			})
		}, RESIZE_SETTLES_MS)
	}

	private readonly onVisibility = (): void => {
		this.update()
		if (this.awaited) this.awaitRestore()
	}

	private readonly onLost = (event: Event): void => {
		// Without this the browser never restores the context.
		event.preventDefault()
		this.lost = true
		this.awaited = true
		this.stopLoop()
		this.events.lost()
		this.awaitRestore()
	}

	/**
	 * Gives the browser its time to restore the context. A phone takes it away in
	 * the background and gives it back only in front, so the time runs only while
	 * the page is seen.
	 */
	private awaitRestore(): void {
		clearTimeout(this.restoreTimer)
		if (document.hidden) return
		this.restoreTimer = setTimeout(
			() =>
				this.fail(
					new Error('The WebGL context was lost and not restored in 3 seconds'),
				),
			RESTORE_TIMEOUT_MS,
		)
	}

	private readonly onRestored = (): void => {
		this.awaited = false
		clearTimeout(this.restoreTimer)
		void this.guard(async () => {
			// Everything the old context held is gone.
			const renderer = new OpeningRenderer(this.canvas, this.light)
			this.renderer = renderer
			const film = (this.wanted ?? this.showing)?.film
			if (film) await renderer.ready(film)
			if (this.renderer !== renderer || renderer.contextLost) return
			// Only now can a picture be drawn; until here nothing asks for one.
			this.lost = false
			if (this.wanted || !this.showing) {
				this.showing = null
				await this.begin()
				return
			}
			if (!this.measure()) return
			this.layOut()
			this.draw()
			this.events.drawn()
			this.update()
		})
	}

	/** Runs a step of the film; an error in it ends the film, never silently. */
	private async guard(step: () => void | Promise<void>): Promise<void> {
		try {
			await step()
		} catch (cause) {
			// A lost context makes every call fail; its own events decide then.
			if (!this.renderer.contextLost) this.fail(cause)
		}
	}

	private fail(cause: unknown): void {
		if (this.disposed) return
		this.dispose()
		this.events.failed(cause)
	}
}

/** `requestIdleCallback`, or a short wait in Safari, which has none. */
function whenIdle(work: () => void): () => void {
	if (typeof requestIdleCallback === 'function') {
		const handle = requestIdleCallback(work)
		return () => cancelIdleCallback(handle)
	}
	const handle = setTimeout(work, 200)
	return () => clearTimeout(handle)
}

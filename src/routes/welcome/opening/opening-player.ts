import { OpeningClock } from './opening-clock'
import { readBrandLight } from './opening-colors'
import type { OpeningFilm, WaitingFilm } from './opening-film'
import { countTap, filmEnd, type Tap } from './opening-films'
import { loadFace } from './opening-glyphs'
import { type OpeningPlaces, openingPlaces } from './opening-places'
import { OpeningRenderer } from './opening-renderer'
import { OpeningResolution } from './opening-resolution'
import {
	WAITING_GONE,
	waitingMotion,
	type WaitingPicture,
} from './opening-waiting'

/** What the screen around the film hears from it. */
export interface OpeningEvents {
	/**
	 * The first picture of the film, or the one that waits for it, is on the
	 * screen, also after a lost context.
	 */
	drawn(): void
	/** The picture was laid out, for the first time or for a new size. */
	laidOut(places: OpeningPlaces): void
	/** LIVERTY MUSIC stands complete. */
	complete(): void
	/** The film's clock runs, from this moment of the film on, in seconds. */
	runs(from: number): void
	/** The film's clock stands still. */
	stands(): void
	/** A tap made the bleed burst, at this moment of the film, in seconds. */
	burst(at: number): void
	/** The browser took the drawing away and may give it back. */
	lost(): void
	/** The film cannot be drawn, for good. */
	failed(cause: unknown): void
}

/** How the opening film is controlled from the screen around it. */
export interface OpeningPlayback {
	/** Shows the picture that waits for the visitor's tap. */
	wait(film: WaitingFilm): void
	/** The waiting picture was tapped here and goes; the film follows by `play`. */
	giveWay(x: number, y: number): void
	/** Plays the film from its start, or shows its finished name as a still picture. */
	play(film: OpeningFilm, still: boolean): void
	/** Whether any of the opening is on the screen; out of sight it stands still. */
	setInView(inView: boolean): void
	/** The pointer over the picture, in CSS pixels from its top left corner. */
	point(x: number, y: number): void
	/** The pointer presses on the picture, or no longer does. */
	press(pressed: boolean): void
	/** No pointer is over the picture any more. */
	unpoint(): void
	/** A tap on the film's picture, in CSS pixels from its top left corner. */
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
/** How fast the waiting picture follows a finger, its coming and its press, per second. */
const FINGER_FOLLOWS = 11
const FINGER_COMES = 7
const FINGER_PRESSES = 26

/** What is on the screen: a waiting picture, a film, or a still picture of one. */
type Showing =
	| { readonly film: WaitingFilm; readonly as: 'waiting' }
	| { readonly film: OpeningFilm; readonly as: 'film' | 'still' }

/** The way towards a goal in `seconds`, 0 to 1, at a speed per second. */
const approach = (speed: number, seconds: number): number =>
	1 - Math.exp(-speed * seconds)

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
	private readonly waitingClock = new OpeningClock()
	private readonly resolution = new OpeningResolution()

	/** What is on the screen, once its first picture is drawn. */
	private showing: Showing | null = null
	/** What is asked for; the one on the screen stays until it is ready. */
	private wanted: Showing | null = null
	/** The tapped waiting picture, which goes while the film begins. */
	private leaving: {
		readonly film: WaitingFilm
		/** The time of the waiting picture when the tap came, and where. */
		readonly at: number
		readonly x: number
		readonly y: number
	} | null = null
	private completed = false

	private inView = true
	/** The context is gone, until pictures can be drawn again. */
	private lost = false
	/** The browser has yet to give the context back. */
	private awaited = false
	private disposed = false

	private pointer: [number, number] = [0, 0]
	private pointerGoal: [number, number] = [0, 0]
	private finger = { x: 0, y: 0, goalX: 0, goalY: 0, there: 0, over: false }
	private pressed = false
	private pressure = 0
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

	public wait(film: WaitingFilm): void {
		this.wanted = { film, as: 'waiting' }
		void this.begin()
	}

	public giveWay(x: number, y: number): void {
		if (this.showing?.as !== 'waiting' || this.leaving) return
		const at = this.waitingClock.time(performance.now())
		this.leaving = { film: this.showing.film, at, x, y }
	}

	public play(film: OpeningFilm, still: boolean): void {
		this.wanted = { film, as: still ? 'still' : 'film' }
		void this.begin()
	}

	public setInView(inView: boolean): void {
		this.inView = inView
		this.update()
	}

	public point(x: number, y: number): void {
		if (!this.width || !this.height) return
		this.pointerGoal = [(x / this.width) * 2 - 1, (y / this.height) * 2 - 1]
		const { finger } = this
		// A finger that comes is there at once, and does not glide in.
		if (!finger.over && finger.there < 0.05) {
			finger.x = x
			finger.y = y
		}
		finger.goalX = x
		finger.goalY = y
		finger.over = true
	}

	public press(pressed: boolean): void {
		this.pressed = pressed
	}

	public unpoint(): void {
		this.finger.over = false
		this.pressed = false
	}

	public tap(x: number, y: number): void {
		if (this.showing?.as !== 'film') return
		const time = this.clock.time(performance.now())
		const tap = countTap(this.showing.film, this.lastTap, { time, x, y })
		if (!tap || tap === this.lastTap) return
		this.lastTap = tap
		this.events.burst(time)
	}

	public dispose(): void {
		this.disposed = true
		this.stopLoop()
		if (this.redrawFrame !== null) cancelAnimationFrame(this.redrawFrame)
		clearTimeout(this.resizeTimer)
		clearTimeout(this.restoreTimer)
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
			await this.compiled(renderer, wanted)
			// The film was started again, or the context was lost, in the meantime.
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
			if (wanted.as !== 'film') this.leaving = null
			this.resolution.restart()
			this.layOut()
			const clock = wanted.as === 'waiting' ? this.waitingClock : this.clock
			clock.restart(0)
			clock.hold(0)
			this.draw()
			// The first picture uploads and compiles; the film starts after it.
			renderer.finish()
			this.events.drawn()
			if (wanted.as === 'still') this.complete()
			this.update()
		})
	}

	private compiled(renderer: OpeningRenderer, what: Showing): Promise<void> {
		return what.as === 'waiting'
			? renderer.waitingReady(what.film)
			: renderer.ready(what.film)
	}

	private get running(): boolean {
		return (
			this.showing !== null &&
			this.showing.as !== 'still' &&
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
		const plays = this.showing?.as === 'film'
		this.waitingClock.run(now)
		if (plays) this.clock.run(now)
		this.drawnAt = now
		this.lastPicture = now
		this.resolution.restart()
		this.loopFrame = requestAnimationFrame(this.loop)
		if (plays) this.events.runs(this.clock.time(now))
	}

	private stopLoop(): void {
		if (this.loopFrame === null) return
		cancelAnimationFrame(this.loopFrame)
		this.loopFrame = null
		// At the last picture, so that drawing it again gives the same one.
		this.clock.hold(this.drawnAt)
		this.waitingClock.hold(this.drawnAt)
		if (this.showing?.as === 'film') this.events.stands()
	}

	private readonly loop = (now: number): void => {
		this.loopFrame = requestAnimationFrame(this.loop)
		void this.guard(() => {
			const interval = now - this.lastPicture
			this.lastPicture = now
			this.followPointer(interval)
			this.followFinger(interval / 1000)
			const plays = this.showing?.as === 'film'
			const clock = plays ? this.clock : this.waitingClock
			const time = clock.time(performance.now())
			// Before the picture: a new resolution clears what is on the screen.
			if (time > WARM_UP && this.resolution.drew(interval)) this.layOut()
			this.draw()
			// A film about to be replaced no longer tells that its name is complete.
			if (plays && !this.wanted && time >= filmEnd(this.showing!.film)) {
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

	private followFinger(seconds: number): void {
		const { finger } = this
		const follows = approach(FINGER_FOLLOWS, seconds)
		finger.x += (finger.goalX - finger.x) * follows
		finger.y += (finger.goalY - finger.y) * follows
		const there = finger.over ? 1 : 0
		finger.there += (there - finger.there) * approach(FINGER_COMES, seconds)
		const pressed = this.pressed ? 1 : 0
		this.pressure +=
			(pressed - this.pressure) * approach(FINGER_PRESSES, seconds)
	}

	private draw(): void {
		if (!this.showing || this.lost) return
		this.drawnAt = performance.now()
		if (this.showing.as === 'waiting') {
			this.drawWaiting(this.showing.film, false)
			return
		}
		const { film } = this.showing
		const still = this.showing.as === 'still'
		this.renderer.draw(film, this.clock.time(this.drawnAt), {
			still,
			tap: this.lastTap,
			pointer: still ? [0, 0] : this.pointer,
		})
		if (!this.leaving) return
		const since = this.waitingClock.time(this.drawnAt) - this.leaving.at
		if (since < WAITING_GONE) this.drawWaiting(this.leaving.film, true)
		else this.leaving = null
	}

	/** The waiting picture, alone or as light over the film that begins. */
	private drawWaiting(film: WaitingFilm, over: boolean): void {
		const { leaving, finger } = this
		const time = this.waitingClock.time(this.drawnAt)
		const since = leaving && time - leaving.at
		const picture: WaitingPicture = {
			time,
			tap: leaving && since !== null && { since, x: leaving.x, y: leaving.y },
			finger: [finger.x, finger.y, finger.there],
			press: this.pressure,
			...waitingMotion(film, leaving?.at ?? time, since),
		}
		this.renderer.drawWaiting(film, picture, over)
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
	}

	/** Reads the picture's size; false while it has none. */
	private measure(): boolean {
		this.width = this.canvas.clientWidth
		this.height = this.canvas.clientHeight
		return this.width > 0 && this.height > 0
	}

	private layOut(): void {
		if (!this.showing || this.lost) return
		const { film } = this.showing
		const { scale } = this.resolution
		const stage = this.renderer.resize(film, this.width, this.height, scale)
		this.events.laidOut(openingPlaces(film, stage))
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
			const what = this.wanted ?? this.showing
			if (what) await this.compiled(renderer, what)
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

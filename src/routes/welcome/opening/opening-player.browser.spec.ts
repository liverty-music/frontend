import '@fontsource/righteous/latin-400.css'
import '../../../styles/main.css'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
	FILM_AFTER_TAP,
	OPENING_FILMS,
	type OpeningFilm,
	type WaitingFilm,
	waitsForTap,
} from './opening-film'
import type { Tap } from './opening-films'
import { type OpeningPlayback, startOpeningPlayer } from './opening-player'
import { OpeningRenderer } from './opening-renderer'
import { OpeningResolution } from './opening-resolution'
import { allowSoftwareWebgl } from './software-webgl.fixture'

const WAITING_FILMS = OPENING_FILMS.filter(waitsForTap)
const SPEC = 'components/infrastructure/fan/web/route/welcome'

let player: OpeningPlayback | null = null
let canvas: HTMLCanvasElement
let refuseSoftwareWebgl: () => void

beforeEach(() => {
	refuseSoftwareWebgl = allowSoftwareWebgl()
})

afterEach(() => {
	refuseSoftwareWebgl()
	player?.dispose()
	player = null
	canvas.remove()
	vi.restoreAllMocks()
})

/** Opens a player on a small canvas of the page, as the opening does. */
async function open() {
	canvas = document.createElement('canvas')
	canvas.style.cssText = 'width:160px;height:90px;display:block'
	document.body.append(canvas)
	const events = {
		drawn: vi.fn(),
		laidOut: vi.fn(),
		complete: vi.fn(),
		lost: vi.fn(),
		failed: vi.fn(),
		runs: vi.fn(),
		stands: vi.fn(),
		burst: vi.fn(),
	}
	player = await startOpeningPlayer(canvas, events)
	return { player, events }
}

/** Starts a film right away. */
async function start(film: OpeningFilm, still = false) {
	const { player, events } = await open()
	player.play(film, still)
	await vi.waitFor(() => expect(events.drawn).toHaveBeenCalled(), 30_000)
	return { player, events }
}

/** Shows the picture that waits for the visitor's tap. */
async function startWaiting(film: WaitingFilm) {
	const { player, events } = await open()
	player.wait(film)
	await vi.waitFor(() => expect(events.drawn).toHaveBeenCalled(), 30_000)
	return { player, events }
}

interface Drawn {
	readonly film: OpeningFilm
	/** The film, or a waiting picture: alone, or over the film that begins. */
	readonly as: 'film' | 'waiting' | 'over'
	/** The film's time, in seconds. */
	readonly time: number
	readonly tap: Tap | null | undefined
	readonly picture: string
}

/** Records every picture drawn from now on, as it comes to the screen. */
function recordPictures(): Drawn[] {
	const pictures: Drawn[] = []
	const { draw, drawWaiting } = OpeningRenderer.prototype
	vi.spyOn(OpeningRenderer.prototype, 'draw').mockImplementation(function (
		this: OpeningRenderer,
		film,
		time,
		options,
	) {
		draw.call(this, film, time, options)
		pictures.push({
			film,
			as: 'film',
			time,
			tap: options?.tap,
			picture: canvas.toDataURL(),
		})
	})
	vi.spyOn(OpeningRenderer.prototype, 'drawWaiting').mockImplementation(
		function (this: OpeningRenderer, film, picture, over) {
			drawWaiting.call(this, film, picture, over)
			pictures.push({
				film,
				as: over ? 'over' : 'waiting',
				time: picture.time,
				tap: null,
				picture: canvas.toDataURL(),
			})
		},
	)
	return pictures
}

/** Waits until `count` more pictures are drawn. */
const drawnAfter = async (pictures: Drawn[], count = 1): Promise<void> => {
	const wanted = pictures.length + count
	await vi.waitFor(
		() => expect(pictures.length).toBeGreaterThanOrEqual(wanted),
		20_000,
	)
}

/** Counts the pictures drawn from now on. */
function countDraws(): () => number {
	const spy = vi.spyOn(canvas.getContext('webgl2')!, 'generateMipmap')
	return () => spy.mock.calls.length
}

/** Makes shaders take until `finish` is called to be ready. */
function slowCompile(): () => void {
	let finish!: () => void
	const compiled = new Promise<void>((resolve) => {
		finish = resolve
	})
	vi.spyOn(OpeningRenderer.prototype, 'ready').mockReturnValue(compiled)
	return finish
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

describe('the opening player', () => {
	it.each(WAITING_FILMS)(
		`@spec ${SPEC} "The waiting picture" moves for as long as %s waits`,
		async (film) => {
			const { player, events } = await startWaiting(film)
			const pictures = recordPictures()
			await drawnAfter(pictures, 4)
			expect(new Set(pictures.map((p) => p.as))).toEqual(new Set(['waiting']))
			expect(new Set(pictures.map((p) => p.picture)).size).toBeGreaterThan(1)
			expect(events.laidOut).toHaveBeenCalled()
			// Nothing of the film is told before the visitor asks for it.
			player.tap(80, 45)
			expect(events.runs).not.toHaveBeenCalled()
			expect(events.burst).not.toHaveBeenCalled()
			expect(events.complete).not.toHaveBeenCalled()
		},
	)

	// @spec components/infrastructure/fan/web/route/welcome "A tap starts Beam"
	// @spec components/infrastructure/fan/web/route/welcome "A tap starts Signal"
	it.each(WAITING_FILMS)(
		'starts the film after a tap, and the waiting picture of %s goes over it',
		async (film) => {
			const { player, events } = await startWaiting(film)
			const pictures = recordPictures()
			player.giveWay(80, 45)
			await wait(FILM_AFTER_TAP[film] * 1000)
			player.play(film, false)
			await vi.waitFor(() => expect(events.runs).toHaveBeenCalledWith(0), {
				timeout: 30_000,
			})
			await vi.waitFor(
				() =>
					expect(pictures.slice(-3).map((p) => p.as)).toEqual(
						Array(3).fill('film'),
					),
				{ timeout: 30_000 },
			)
			const order = pictures.map((p) => p.as)
			const begins = order.indexOf('film')
			expect(pictures[begins].time).toBe(0)
			expect(order.slice(begins)).not.toContain('waiting')
		},
	)

	// @spec components/infrastructure/fan/web/route/welcome "Out of sight"
	it('draws nothing out of sight and continues from the picture it stopped at', async () => {
		const { player, events } = await start('signal')
		const pictures = recordPictures()
		await vi.waitFor(() => expect(pictures.at(-1)?.time).toBeGreaterThan(1), {
			timeout: 20_000,
		})
		player.setInView(false)
		expect(events.stands).toHaveBeenCalledTimes(1)
		const last = pictures.at(-1)!
		const before = pictures.length
		// A pointer does not make it draw.
		player.point(80, 45)
		await wait(2000)
		expect(pictures).toHaveLength(before)

		player.setInView(true)
		await drawnAfter(pictures)
		// Far less than the time out of sight: it goes on from where it stood.
		expect(pictures[before].time - last.time).toBeLessThan(1)
		expect(events.runs.mock.lastCall![0]).toBeCloseTo(last.time, 1)
	})

	// @spec components/infrastructure/fan/web/route/welcome "The waiting picture rests out of sight"
	it('rests out of sight while it waits, too', async () => {
		const { player } = await startWaiting('beam')
		const pictures = recordPictures()
		await drawnAfter(pictures, 2)
		player.setInView(false)
		const before = pictures.length
		await wait(1000)
		expect(pictures).toHaveLength(before)
		player.setInView(true)
		await drawnAfter(pictures)
		expect(pictures[before].time - pictures[before - 1].time).toBeLessThan(0.9)
	})

	it('draws the still picture once, and again only for a new size', async () => {
		const { events } = await start('beam', true)
		expect(events.complete).toHaveBeenCalledTimes(1)
		expect(events.runs).not.toHaveBeenCalled()
		const draws = countDraws()
		await wait(500)
		expect(draws()).toBe(0)
		canvas.style.width = '200px'
		await vi.waitFor(() => expect(draws()).toBe(1), 10_000)
	})

	// @spec components/infrastructure/fan/web/route/welcome "The film stops while it plays"
	it('gives up when the browser takes the drawing away for good', async () => {
		const { events } = await start('horizon')
		const extension = canvas
			.getContext('webgl2')!
			.getExtension('WEBGL_lose_context')!
		extension.loseContext()
		await vi.waitFor(() => expect(events.lost).toHaveBeenCalled(), 10_000)
		await vi.waitFor(() => expect(events.failed).toHaveBeenCalled(), 10_000)
	})

	it('goes on when the browser gives the drawing back', async () => {
		const { events } = await start('horizon')
		const extension = canvas
			.getContext('webgl2')!
			.getExtension('WEBGL_lose_context')!
		extension.loseContext()
		await vi.waitFor(() => expect(events.lost).toHaveBeenCalled(), 10_000)
		extension.restoreContext()
		await vi.waitFor(() => expect(events.drawn).toHaveBeenCalledTimes(2), {
			timeout: 30_000,
		})
		expect(events.failed).not.toHaveBeenCalled()
	})

	// @spec components/infrastructure/fan/web/route/welcome "A tap on the name"
	it('bursts once for two taps, from the first tapped point', async () => {
		const { player, events } = await start('horizon')
		// A tap before the name is complete counts for nothing.
		player.tap(40, 30)
		expect(events.burst).not.toHaveBeenCalled()
		await vi.waitFor(() => expect(events.complete).toHaveBeenCalled(), 30_000)
		const pictures = recordPictures()
		player.tap(40, 30)
		await drawnAfter(pictures)
		const first = pictures.at(-1)!.tap!
		expect([first.x, first.y]).toEqual([40, 30])
		player.tap(120, 60)
		await drawnAfter(pictures)
		expect(pictures.at(-1)!.tap).toBe(first)
		expect(events.burst.mock.calls).toEqual([[first.time]])

		// How soon another one counts is in opening-films.spec.ts and, for what a
		// quicker one would flash, in opening-flash.browser.spec.ts.
		await vi.waitFor(
			() => expect(pictures.at(-1)!.time - first.time).toBeGreaterThan(1.05),
			20_000,
		)
		player.tap(100, 50)
		await drawnAfter(pictures)
		expect(pictures.at(-1)!.tap).toMatchObject({ x: 100, y: 50 })
	})

	it('waits for the drawing as long as the page is in the background', async () => {
		const { events } = await start('horizon')
		const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
		const extension = canvas
			.getContext('webgl2')!
			.getExtension('WEBGL_lose_context')!
		extension.loseContext()
		await vi.waitFor(() => expect(events.lost).toHaveBeenCalled(), 10_000)
		await wait(3500)
		expect(events.failed).not.toHaveBeenCalled()
		// In front again, the browser has its time from now on.
		hidden.mockReturnValue(false)
		document.dispatchEvent(new Event('visibilitychange'))
		await vi.waitFor(() => expect(events.failed).toHaveBeenCalled(), 10_000)
	})

	it('gives up when the restored drawing is done in software', async () => {
		const { events } = await start('horizon')
		const extension = canvas
			.getContext('webgl2')!
			.getExtension('WEBGL_lose_context')!
		extension.loseContext()
		await vi.waitFor(() => expect(events.lost).toHaveBeenCalled(), 10_000)
		refuseSoftwareWebgl()
		extension.restoreContext()
		await vi.waitFor(() => expect(events.failed).toHaveBeenCalled(), 2500)
	})

	it('puts a picture on the screen in the frame that changes the resolution', async () => {
		await start('horizon')
		let cleared = false
		let empty = 0
		let changes = 0
		const { resize, draw } = OpeningRenderer.prototype
		vi.spyOn(OpeningRenderer.prototype, 'resize').mockImplementation(function (
			this: OpeningRenderer,
			...args
		) {
			const stage = resize.apply(this, args)
			cleared = true
			changes++
			// Once the frame's work is over, the canvas must hold a picture.
			queueMicrotask(() => {
				if (cleared) empty++
			})
			return stage
		})
		vi.spyOn(OpeningRenderer.prototype, 'draw').mockImplementation(function (
			this: OpeningRenderer,
			...args
		) {
			draw.apply(this, args)
			cleared = false
		})
		vi.spyOn(OpeningResolution.prototype, 'drew').mockReturnValue(true)
		await vi.waitFor(() => expect(changes).toBeGreaterThan(2), 20_000)
		expect(empty).toBe(0)
	})

	it('survives going out of sight and back while a restored drawing is being prepared', async () => {
		const { player, events } = await start('horizon')
		const extension = canvas
			.getContext('webgl2')!
			.getExtension('WEBGL_lose_context')!
		extension.loseContext()
		await vi.waitFor(() => expect(events.lost).toHaveBeenCalled(), 10_000)
		const finish = slowCompile()
		extension.restoreContext()
		await wait(300)
		player.setInView(false)
		player.setInView(true)
		// The visitor comes back to the page only now.
		document.dispatchEvent(new Event('visibilitychange'))
		await wait(3500)
		expect(events.failed).not.toHaveBeenCalled()
		finish()
		await vi.waitFor(() => expect(events.drawn).toHaveBeenCalledTimes(2), {
			timeout: 30_000,
		})
	})

	it('does not call a film complete that is about to be replaced', async () => {
		const { player, events } = await start('cross')
		const finish = slowCompile()
		player.play('horizon', false)
		// Cross would be complete after 2.5 seconds.
		await wait(3500)
		expect(events.complete).not.toHaveBeenCalled()
		finish()
		await vi.waitFor(() => expect(events.complete).toHaveBeenCalledTimes(1), {
			timeout: 30_000,
		})
	})

	const silent = {
		drawn: () => {},
		laidOut: () => {},
		complete: () => {},
		lost: () => {},
		failed: () => {},
		runs: () => {},
		stands: () => {},
		burst: () => {},
	}

	it('fails when the browser offers no WebGL2', async () => {
		canvas = document.createElement('canvas')
		vi.spyOn(canvas, 'getContext').mockReturnValue(null)
		await expect(startOpeningPlayer(canvas, silent)).rejects.toThrow(
			'WebGL2 is unavailable',
		)
	})

	it('fails where only software draws WebGL2', async () => {
		refuseSoftwareWebgl()
		canvas = document.createElement('canvas')
		// Without a graphics processor, as here in CI, this is the browser's own
		// answer; with one, the name stands for it.
		vi.spyOn(WebGL2RenderingContext.prototype, 'getParameter').mockReturnValue(
			'ANGLE (Google, Vulkan (SwiftShader Device), SwiftShader)',
		)
		await expect(startOpeningPlayer(canvas, silent)).rejects.toThrow(/WebGL2/)
	})
})

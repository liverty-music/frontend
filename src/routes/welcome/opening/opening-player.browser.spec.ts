import '@fontsource/righteous/latin-400.css'
import '../../../styles/main.css'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { OpeningFilm } from './opening-film'
import type { Tap } from './opening-films'
import { type OpeningPlayback, startOpeningPlayer } from './opening-player'
import { OpeningRenderer } from './opening-renderer'
import { OpeningResolution } from './opening-resolution'
import { allowSoftwareWebgl } from './software-webgl.fixture'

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

/** Starts a film on a small canvas of the page, as the opening does. */
async function start(film: OpeningFilm, still = false) {
	canvas = document.createElement('canvas')
	canvas.style.cssText = 'width:160px;height:90px;display:block'
	document.body.append(canvas)
	const events = {
		drawn: vi.fn(),
		complete: vi.fn(),
		lost: vi.fn(),
		failed: vi.fn(),
	}
	player = await startOpeningPlayer(canvas, events)
	player.play(film, still)
	await vi.waitFor(() => expect(events.drawn).toHaveBeenCalled(), 30_000)
	return { player, events }
}

const nextFrame = () =>
	new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))

interface Drawn {
	readonly film: OpeningFilm
	/** The film's time, in seconds. */
	readonly time: number
	readonly tap: Tap | null | undefined
	readonly picture: string
}

/** Records every picture drawn from now on, as it comes to the screen. */
function recordPictures(): Drawn[] {
	const pictures: Drawn[] = []
	const { draw } = OpeningRenderer.prototype
	vi.spyOn(OpeningRenderer.prototype, 'draw').mockImplementation(function (
		this: OpeningRenderer,
		film,
		time,
		options,
	) {
		draw.call(this, film, time, options)
		pictures.push({
			film,
			time,
			tap: options?.tap,
			picture: canvas.toDataURL(),
		})
	})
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
	// @spec components/infrastructure/fan/web/route/welcome "Another film"
	it('plays another film from its start', async () => {
		const { player } = await start('horizon')
		const pictures = recordPictures()
		await vi.waitFor(() => expect(pictures.at(-1)?.time).toBeGreaterThan(1), {
			timeout: 20_000,
		})
		const before = pictures.length
		player.play('scratch', false)
		await vi.waitFor(() => expect(pictures.at(-1)?.film).toBe('scratch'), {
			timeout: 20_000,
		})
		await drawnAfter(pictures)
		const scratch = pictures.slice(before).filter((p) => p.film === 'scratch')
		expect(scratch[0].time).toBe(0)
		// It runs on from there, and Horizon does not come back.
		expect(scratch.at(-1)!.time).toBeGreaterThan(0)
		expect(pictures.at(-1)!.film).toBe('scratch')
	})

	// @spec components/infrastructure/fan/web/route/welcome "The same film again"
	it('plays the same film again from its start', async () => {
		const { player } = await start('horizon')
		const pictures = recordPictures()
		await vi.waitFor(() => expect(pictures.at(-1)?.time).toBeGreaterThan(1), {
			timeout: 20_000,
		})
		const before = pictures.length
		player.play('horizon', false)
		await vi.waitFor(
			() => expect(pictures.slice(before).map((p) => p.time)).toContain(0),
			20_000,
		)
		await drawnAfter(pictures, 2)
		expect(pictures.at(-1)!.time).toBeGreaterThan(0)
		expect(pictures.at(-1)!.time).toBeLessThan(1)
	})

	// @spec components/infrastructure/fan/web/route/welcome "A tab ends the pause"
	it('plays a film from its start although the last one was paused', async () => {
		const { player } = await start('horizon')
		const pictures = recordPictures()
		await drawnAfter(pictures, 3)
		player.pause()
		await wait(300)
		const before = pictures.length
		player.play('cross', false)
		await drawnAfter(pictures, 3)
		const cross = pictures.slice(before)
		expect(cross.every((p) => p.film === 'cross')).toBe(true)
		expect(cross[0].time).toBe(0)
		expect(cross.at(-1)!.time).toBeGreaterThan(0)
	})

	it(`@spec ${SPEC} "Pause and continue"`, async () => {
		const { player } = await start('horizon')
		const pictures = recordPictures()
		await vi.waitFor(() => expect(pictures.at(-1)?.time).toBeGreaterThan(1), {
			timeout: 20_000,
		})
		player.pause()
		const held = pictures.at(-1)!
		const before = pictures.length
		// The film's clock stands still however long the pause is.
		await wait(2000)
		expect(pictures).toHaveLength(before)
		// A scroll draws the held picture once more, and it is the same one.
		player.setScrolled(1e-9)
		await drawnAfter(pictures)
		player.setScrolled(0)
		await drawnAfter(pictures)
		expect(pictures.at(-1)!.time).toBe(held.time)
		expect(pictures.at(-1)!.picture).toBe(held.picture)

		player.resume()
		await drawnAfter(pictures)
		const next = pictures.at(-1)!
		expect(next.picture).not.toBe(held.picture)
		// Far less than the pause: it goes on from where it stood.
		expect(next.time - held.time).toBeLessThan(1)
	})

	// @spec components/infrastructure/fan/web/route/welcome "Out of sight"
	it('draws nothing out of sight and continues from the picture it stopped at', async () => {
		const { player } = await start('signal')
		const pictures = recordPictures()
		await vi.waitFor(() => expect(pictures.at(-1)?.time).toBeGreaterThan(1), {
			timeout: 20_000,
		})
		player.setInView(false)
		const last = pictures.at(-1)!
		const before = pictures.length
		// Neither a scroll nor a pointer makes it draw.
		player.setScrolled(1)
		player.point(0.5, 0.5)
		await wait(2000)
		expect(pictures).toHaveLength(before)

		// Seen again, it stands at the picture it stopped at; the pause shows it
		// before the film runs on.
		player.pause()
		player.setScrolled(0)
		player.setInView(true)
		await drawnAfter(pictures)
		expect(pictures.at(-1)!.time).toBe(last.time)
		expect(pictures.at(-1)!.picture).toBe(last.picture)
		player.resume()
		await drawnAfter(pictures)
		expect(pictures.at(-1)!.time - last.time).toBeLessThan(1)
	})

	it('draws the still picture once and again only when the visitor scrolls', async () => {
		const { player, events } = await start('beam', true)
		expect(events.complete).toHaveBeenCalledTimes(1)
		const draws = countDraws()
		await wait(500)
		expect(draws()).toBe(0)
		player.setScrolled(0.5)
		await vi.waitFor(() => expect(draws()).toBe(1), 10_000)
	})

	it('draws a still picture afresh when it comes back at once', async () => {
		const { player } = await start('beam', true)
		player.setScrolled(1)
		await nextFrame()
		await nextFrame()
		player.setInView(false)
		await nextFrame()
		// The scroll is told before the opening is seen again.
		const draws = countDraws()
		player.setScrolled(0)
		await nextFrame()
		await nextFrame()
		expect(draws()).toBe(0)
		player.setInView(true)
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
		await vi.waitFor(() => expect(events.complete).toHaveBeenCalled(), 30_000)
		const pictures = recordPictures()
		player.tap(40, 30)
		await drawnAfter(pictures)
		const first = pictures.at(-1)!.tap!
		expect([first.x, first.y]).toEqual([40, 30])
		player.tap(120, 60)
		await drawnAfter(pictures)
		expect(pictures.at(-1)!.tap).toBe(first)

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
			resize.apply(this, args)
			cleared = true
			changes++
			// Once the frame's work is over, the canvas must hold a picture.
			queueMicrotask(() => {
				if (cleared) empty++
			})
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

	it('survives a scroll and a return while a restored drawing is being prepared', async () => {
		const { player, events } = await start('horizon')
		const extension = canvas
			.getContext('webgl2')!
			.getExtension('WEBGL_lose_context')!
		extension.loseContext()
		await vi.waitFor(() => expect(events.lost).toHaveBeenCalled(), 10_000)
		const finish = slowCompile()
		extension.restoreContext()
		await wait(300)
		player.setScrolled(0.3)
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
		complete: () => {},
		lost: () => {},
		failed: () => {},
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

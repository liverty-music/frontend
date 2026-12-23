import '@fontsource/righteous/latin-400.css'
import '../../../styles/main.css'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { OpeningFilm } from './opening-film'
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

/** The picture as it was drawn last: read in the same frame, before it is cleared. */
async function pictureAfter(draw: () => void): Promise<string> {
	const read = new Promise<string>((resolve) => {
		const gl = canvas.getContext('webgl2')!
		const drawArrays = gl.drawArrays.bind(gl)
		vi.spyOn(gl, 'drawArrays').mockImplementation((...args) => {
			drawArrays(...args)
			// The last pass draws to the screen.
			if (!gl.getParameter(gl.FRAMEBUFFER_BINDING)) resolve(canvas.toDataURL())
		})
	})
	draw()
	const picture = await read
	vi.restoreAllMocks()
	return picture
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
	it(`@spec ${SPEC} "Pause and continue"`, async () => {
		const { player, events } = await start('horizon')
		await vi.waitFor(() => expect(events.complete).toHaveBeenCalled(), 30_000)
		player.pause()
		const draws = countDraws()
		// A scroll of no distance draws the held picture once more.
		await wait(1000)
		expect(draws()).toBe(0)
		vi.restoreAllMocks()
		let position = 0
		const redraw = () => {
			position = position === 0 ? 1e-9 : 0
			player.setScrolled(position)
		}
		const before = await pictureAfter(redraw)
		await wait(1000)
		expect(await pictureAfter(redraw)).toBe(before)
		player.resume()
		await vi.waitFor(async () => {
			expect(await pictureAfter(() => {})).not.toBe(before)
		}, 10_000)
	})

	// @spec components/infrastructure/fan/web/route/welcome "Out of sight"
	it('draws nothing out of sight and continues from the picture it stopped at', async () => {
		const { player } = await start('signal')
		player.setInView(false)
		await nextFrame()
		const draws = countDraws()
		await wait(1000)
		// Neither a scroll nor a pointer makes it draw.
		player.setScrolled(1)
		player.point(0.5, 0.5)
		await wait(200)
		expect(draws()).toBe(0)
		player.setInView(true)
		await vi.waitFor(() => expect(draws()).toBeGreaterThan(0), 10_000)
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
	it('bursts once for two quick taps, from the first tapped point', async () => {
		const { player, events } = await start('horizon')
		await vi.waitFor(() => expect(events.complete).toHaveBeenCalled(), 30_000)
		const gl = canvas.getContext('webgl2')!
		const fields: number[][] = []
		const getUniformLocation = gl.getUniformLocation.bind(gl)
		const program = gl.getParameter(gl.CURRENT_PROGRAM) as WebGLProgram
		// The post pass runs last and reads the bleed's field.
		const read = () => {
			const at = getUniformLocation(program, 'uBleedField')!
			const strength = getUniformLocation(program, 'uBleed')!
			return [
				...(gl.getUniform(program, at) as Float32Array),
				gl.getUniform(program, strength) as number,
			]
		}
		player.tap(40, 30)
		player.tap(120, 60)
		await vi.waitFor(async () => {
			await nextFrame()
			fields.push(read())
			// The burst has ended: 0.5 s of film after the tap.
			expect(fields.some(([, , kind]) => kind === 2)).toBe(true)
			expect(fields.at(-1)![2]).not.toBe(2)
		}, 20_000)
		const burst = fields.filter(([, , kind]) => kind === 2)
		for (const [x, y] of burst) expect([x, y]).toEqual([40, 30])
	})

	const silent = {
		drawn: () => {},
		complete: () => {},
		lost: () => {},
		failed: () => {},
	}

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

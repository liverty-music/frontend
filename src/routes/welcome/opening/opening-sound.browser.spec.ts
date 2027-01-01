import '@fontsource/righteous/latin-400.css'
import '../../../styles/main.css'
import { DI, Registration } from 'aurelia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ILocalStorage } from '../../../adapter/storage/local-storage'
import { AudioEngine } from '../../../services/audio-engine'
import { type OpeningPlayback, startOpeningPlayer } from './opening-player'
import { OpeningRenderer } from './opening-renderer'
import { OpeningSound } from './opening-sound'
import { IOpeningSoundLoader } from './opening-sound-loader'
import { allowSoftwareWebgl } from './software-webgl.fixture'

const SPEC = 'components/infrastructure/fan/web/route/welcome'
/** The delay the browser reports, as with Bluetooth headphones, in seconds. */
const OUTPUT_DELAY = 0.2

/**
 * The real film with its real sound, on an AudioContext that runs. Whether a
 * sound is heard cannot be measured here, so the tests compare where in the
 * sound each start is with the film's clock.
 */
describe('the opening film with its sound', () => {
	let canvas: HTMLCanvasElement
	let player: OpeningPlayback
	let sound: OpeningSound
	let refuseSoftwareWebgl: () => void
	/** What each start and stop was, with the wall time. */
	let starts: { at: number; offset: number }[]
	let stops: number[]
	/** The pictures drawn: the film's time and the wall time. */
	let pictures: { at: number; time: number }[]

	beforeEach(async () => {
		refuseSoftwareWebgl = allowSoftwareWebgl()
		starts = []
		stops = []
		pictures = []
		// A context runs only after a tap, or where the browser is told to allow it.
		vi.spyOn(AudioContext.prototype, 'state', 'get').mockReturnValue('running')
		vi.spyOn(AudioContext.prototype, 'outputLatency', 'get').mockReturnValue(
			OUTPUT_DELAY,
		)
		// The sound is made with sources of its own, which are left alone.
		const { start, stop } = AudioBufferSourceNode.prototype
		vi.spyOn(AudioBufferSourceNode.prototype, 'start').mockImplementation(
			function (this: AudioBufferSourceNode, when, offset, duration) {
				if (this.context instanceof OfflineAudioContext) {
					start.call(this, when, offset, duration)
					return
				}
				starts.push({ at: performance.now(), offset: offset ?? 0 })
			},
		)
		vi.spyOn(AudioBufferSourceNode.prototype, 'stop').mockImplementation(
			function (this: AudioBufferSourceNode, when) {
				if (this.context instanceof OfflineAudioContext) stop.call(this, when)
				else stops.push(performance.now())
			},
		)
		const { draw } = OpeningRenderer.prototype
		vi.spyOn(OpeningRenderer.prototype, 'draw').mockImplementation(function (
			this: OpeningRenderer,
			film,
			time,
			options,
		) {
			pictures.push({ at: performance.now(), time })
			draw.call(this, film, time, options)
		})

		canvas = document.createElement('canvas')
		canvas.style.cssText = 'width:160px;height:90px;display:block'
		document.body.append(canvas)
		const container = DI.createContainer()
		container.register(
			Registration.instance(ILocalStorage, { getItem: () => null }),
		)
		sound = new OpeningSound(
			container.invoke(AudioEngine),
			container.get(IOpeningSoundLoader),
		)
		player = await startOpeningPlayer(canvas, {
			drawn: () => {},
			complete: () => {},
			lost: () => {},
			failed: (cause) => {
				throw cause
			},
			runs: (from) => sound.runs(from),
			stands: () => sound.stands(),
			burst: (at) => sound.burst(at),
		})
		await sound.turnOn('signal')
		player.play('signal', false)
		await vi.waitFor(() => expect(starts).toHaveLength(1), 30_000)
	})

	afterEach(() => {
		player.dispose()
		canvas.remove()
		refuseSoftwareWebgl()
		vi.restoreAllMocks()
	})

	/** The film's time at the moment of the last start of the sound. */
	async function filmTimeAtLastStart(): Promise<number> {
		const start = starts.at(-1)!
		await vi.waitFor(
			() => expect(pictures.at(-1)!.at).toBeGreaterThan(start.at),
			20_000,
		)
		// The clock follows the wall time, so the next picture tells it.
		const next = pictures.find((p) => p.at > start.at)!
		return next.time - (next.at - start.at) / 1000
	}

	async function expectInStep(): Promise<void> {
		const heard = starts.at(-1)!.offset - OUTPUT_DELAY
		expect(Math.abs(heard - (await filmTimeAtLastStart()))).toBeLessThan(0.1)
	}

	const filmReaches = (time: number) =>
		vi.waitFor(
			() => expect(pictures.at(-1)!.time).toBeGreaterThan(time),
			30_000,
		)

	it(`@spec ${SPEC} "Slow headphones" in the real film`, async () => {
		expect(starts[0].offset).toBeCloseTo(OUTPUT_DELAY, 1)
		await expectInStep()
	})

	it(`@spec ${SPEC} "Pause and continue with sound" in the real film`, async () => {
		await filmReaches(1)
		player.pause()
		expect(stops).toHaveLength(1)
		await new Promise((resolve) => setTimeout(resolve, 1000))
		expect(starts).toHaveLength(1)
		player.resume()
		expect(starts).toHaveLength(2)
		await expectInStep()
	})

	it(`@spec ${SPEC} "Scrolling away"`, async () => {
		await filmReaches(0.5)
		player.setInView(false)
		expect(stops).toHaveLength(1)
		player.setInView(true)
		expect(starts).toHaveLength(2)
		await expectInStep()
	})

	it('stops in the background and comes back in step', async () => {
		await filmReaches(0.5)
		const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
		document.dispatchEvent(new Event('visibilitychange'))
		expect(stops).toHaveLength(1)
		hidden.mockReturnValue(false)
		document.dispatchEvent(new Event('visibilitychange'))
		expect(starts).toHaveLength(2)
		await expectInStep()
	})
})

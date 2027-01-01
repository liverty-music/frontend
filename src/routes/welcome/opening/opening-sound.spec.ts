import { DI } from 'aurelia'
import {
	afterEach,
	beforeEach,
	describe,
	expect,
	it,
	type Mock,
	vi,
} from 'vitest'

import type { IAudioEngine } from '../../../services/audio-engine'
import { OPENING_FILMS, type OpeningFilm } from './opening-film'
import { OpeningSound } from './opening-sound'
import { IOpeningSoundLoader } from './opening-sound-loader'

const SPEC = 'components/infrastructure/fan/web/route/welcome'

/** Which clip plays, from which moment of it, and whether it was stopped. */
interface Played {
	readonly clip: string
	readonly from: number
	stopped: boolean
}

describe('the sound of an opening film', () => {
	let played: Played[]
	let load: ReturnType<typeof vi.fn>
	let unlock: ReturnType<typeof vi.fn>
	let audio: { muted: boolean }
	let heard: Mock<() => void>
	let failed: Mock<(cause: unknown) => void>
	let sound: OpeningSound
	/** The wall time, in milliseconds. */
	let now: number

	const clip = (name: string, duration: number) => ({
		duration,
		toString: () => name,
	})

	beforeEach(() => {
		played = []
		now = 1000
		vi.spyOn(performance, 'now').mockImplementation(() => now)
		unlock = vi.fn()
		heard = vi.fn()
		failed = vi.fn()
		load = vi.fn(async () => ({ film: clip('film', 4), tap: clip('tap', 1) }))
		audio = {
			muted: false,
			unlock,
			playClip: (given: unknown, from: number) => {
				const entry: Played = { clip: String(given), from, stopped: false }
				played.push(entry)
				return () => {
					entry.stopped = true
				}
			},
		} as { muted: boolean }
		sound = new OpeningSound(
			audio as unknown as IAudioEngine,
			{
				has: (film: OpeningFilm) => film === 'beam' || film === 'signal',
				load,
			} as unknown as IOpeningSoundLoader,
			{ heard, failed },
		)
	})

	afterEach(() => {
		vi.restoreAllMocks()
	})

	const playing = () => played.filter((p) => !p.stopped)
	/** Waits for the sound and starts it, as the visitor's tap does. */
	const ready = async (film: OpeningFilm = 'beam') => {
		sound.make(film)
		await sound.settled()
		sound.start()
	}

	it('belongs to Beam and Signal only', async () => {
		const loader = DI.createContainer().get(IOpeningSoundLoader)
		expect(OPENING_FILMS.filter((film) => loader.has(film))).toEqual([
			'beam',
			'signal',
		])
		await expect(loader.load('horizon')).rejects.toThrow('has no sound')
		sound.make('horizon')
		await sound.settled()
		expect(load).not.toHaveBeenCalled()
	})

	it('is made without a tap, but silent and locked until one', async () => {
		sound.make('beam')
		sound.make('beam')
		await sound.settled()
		expect(load).toHaveBeenCalledTimes(1)
		sound.runs(0)
		sound.burst(1)
		expect(played).toEqual([])
		expect(unlock).not.toHaveBeenCalled()
		sound.start()
		expect(unlock).toHaveBeenCalledTimes(1)
	})

	it(`@spec ${SPEC} "Film and sound start together"`, async () => {
		await ready()
		sound.runs(0)
		expect(playing()).toEqual([{ clip: 'film', from: 0, stopped: false }])
		expect(heard).toHaveBeenCalledTimes(1)
	})

	it(`@spec ${SPEC} "The sound is not ready yet" joins at the film's moment`, async () => {
		let finish!: (clips: object) => void
		load.mockReturnValue(
			new Promise((resolve) => {
				finish = resolve
			}),
		)
		sound.make('beam')
		sound.start()
		sound.runs(0)
		expect(played).toEqual([])
		expect(heard).not.toHaveBeenCalled()
		now += 1000
		finish({ film: clip('film', 4), tap: clip('tap', 1) })
		await sound.settled()
		expect(playing()).toEqual([{ clip: 'film', from: 1, stopped: false }])
		expect(heard).toHaveBeenCalledTimes(1)
	})

	it('says nothing for a film that stands when the sound is ready', async () => {
		sound.make('beam')
		sound.start()
		sound.runs(0)
		sound.stands()
		await sound.settled()
		expect(played).toEqual([])
		sound.runs(1)
		expect(playing()).toEqual([{ clip: 'film', from: 1, stopped: false }])
	})

	it(`@spec ${SPEC} "Sound Effects off"`, async () => {
		audio.muted = true
		await ready()
		sound.runs(0)
		expect(load).not.toHaveBeenCalled()
		expect(unlock).not.toHaveBeenCalled()
		expect(played).toEqual([])
		expect(heard).not.toHaveBeenCalled()
	})

	it(`@spec ${SPEC} "The sound cannot be loaded"`, async () => {
		const cause = new TypeError('Failed to fetch')
		load.mockRejectedValue(cause)
		await ready()
		sound.runs(0)
		sound.burst(3)
		expect(played).toEqual([])
		expect(heard).not.toHaveBeenCalled()
		expect(failed.mock.calls).toEqual([[cause]])
	})

	it('stops with the film and goes on from the same moment', async () => {
		await ready()
		sound.runs(0)
		sound.stands()
		expect(playing()).toEqual([])
		sound.runs(1)
		expect(playing()).toEqual([{ clip: 'film', from: 1, stopped: false }])
	})

	it(`@spec ${SPEC} "Two quick taps with sound"`, async () => {
		await ready('signal')
		sound.runs(0)
		// The film reports only the tap that counts (`countTap`).
		sound.burst(5)
		expect(playing().filter((p) => p.clip === 'tap')).toEqual([
			{ clip: 'tap', from: 0, stopped: false },
		])
	})

	it(`@spec ${SPEC} "The finished name"`, async () => {
		await ready()
		// Back from Screen 1, long after the film's sound has ended.
		sound.runs(10)
		expect(played).toEqual([])
		expect(heard).not.toHaveBeenCalled()
	})

	it('goes on with the sound of a tap after a rest, but not after a new start', async () => {
		await ready()
		sound.runs(0)
		sound.burst(5)
		sound.stands()
		sound.runs(5.25)
		expect(playing()).toEqual([{ clip: 'tap', from: 0.25, stopped: false }])
		sound.stands()
		sound.runs(0)
		expect(playing()).toEqual([{ clip: 'film', from: 0, stopped: false }])
	})

	it('is silent once ended, until the visitor starts the film again', async () => {
		await ready()
		sound.runs(0)
		sound.end()
		expect(playing()).toEqual([])
		sound.runs(1)
		expect(playing()).toEqual([])
		sound.start()
		sound.runs(0)
		expect(playing()).toEqual([{ clip: 'film', from: 0, stopped: false }])
	})
})

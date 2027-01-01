import { DI } from 'aurelia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { IAudioEngine } from '../../../services/audio-engine'
import { OPENING_FILMS } from './opening-film'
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
	let sound: OpeningSound

	beforeEach(() => {
		played = []
		unlock = vi.fn()
		load = vi.fn(async () => ({ film: 'film clip', tap: 'tap clip' }))
		sound = new OpeningSound(
			{
				unlock,
				playClip: (clip: unknown, from: number) => {
					const entry: Played = { clip: String(clip), from, stopped: false }
					played.push(entry)
					return () => {
						entry.stopped = true
					}
				},
			} as unknown as IAudioEngine,
			{ has: () => true, load } as unknown as IOpeningSoundLoader,
		)
	})

	const heard = () => played.filter((p) => !p.stopped)

	it('belongs to Beam and Signal only', async () => {
		const loader = DI.createContainer().get(IOpeningSoundLoader)
		expect(OPENING_FILMS.filter((film) => loader.has(film))).toEqual([
			'beam',
			'signal',
		])
		await expect(loader.load('horizon')).rejects.toThrow('has no sound')
	})

	it('unlocks the audio in the tap itself, before it loads anything', () => {
		void sound.turnOn('beam')
		expect(unlock).toHaveBeenCalledTimes(1)
		expect(unlock.mock.invocationCallOrder[0]).toBeLessThan(
			load.mock.invocationCallOrder[0],
		)
	})

	it(`@spec ${SPEC} "Pause and continue with sound"`, async () => {
		await sound.turnOn('beam')
		sound.runs(0)
		expect(heard()).toEqual([{ clip: 'film clip', from: 0, stopped: false }])
		sound.stands()
		expect(heard()).toEqual([])
		sound.runs(1)
		expect(heard()).toEqual([{ clip: 'film clip', from: 1, stopped: false }])
	})

	it(`@spec ${SPEC} "Two quick taps with sound"`, async () => {
		await sound.turnOn('signal')
		sound.runs(0)
		// The film reports only the tap that counts (`countTap`).
		sound.burst(5)
		expect(heard().filter((p) => p.clip === 'tap clip')).toEqual([
			{ clip: 'tap clip', from: 0, stopped: false },
		])
	})

	it(`@spec ${SPEC} "Taps without sound"`, () => {
		sound.runs(0)
		sound.burst(5)
		expect(played).toEqual([])
	})

	it('goes on with the sound of a tap after a pause, but not after a new start', async () => {
		await sound.turnOn('beam')
		sound.runs(0)
		sound.burst(5)
		sound.stands()
		sound.runs(5.25)
		expect(heard()).toEqual([
			{ clip: 'film clip', from: 5.25, stopped: false },
			{ clip: 'tap clip', from: 0.25, stopped: false },
		])
		sound.stands()
		sound.runs(0)
		expect(heard()).toEqual([{ clip: 'film clip', from: 0, stopped: false }])
	})

	it('is silent once turned off, and needs no second load to come back', async () => {
		await sound.turnOn('beam')
		sound.runs(0)
		sound.turnOff()
		expect(heard()).toEqual([])
		sound.runs(1)
		expect(heard()).toEqual([])
		await sound.turnOn('beam')
		expect(load).toHaveBeenCalledTimes(1)
	})

	it('stays off when the sound cannot be loaded, and can be tried again', async () => {
		load.mockRejectedValueOnce(new TypeError('Failed to fetch'))
		await expect(sound.turnOn('beam')).rejects.toThrow('Failed to fetch')
		expect(sound.on).toBe(false)
		await sound.turnOn('beam')
		expect(sound.on).toBe(true)
	})
})

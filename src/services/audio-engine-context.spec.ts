import { createFixture } from '@aurelia/testing'
import { DI, Registration } from 'aurelia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { FakeAudioContext } from '../../test/helpers/fake-audio-context'
import { ILocalStorage } from '../adapter/storage/local-storage'
import { StorageKeys } from '../constants/storage-keys'
import { AudioEngine, FirstTapSoundTask, IAudioEngine } from './audio-engine'

function engine(stored: Record<string, string> = {}): AudioEngine {
	const container = DI.createContainer()
	container.register(
		Registration.instance(ILocalStorage, {
			getItem: (k: string) => stored[k] ?? null,
			setItem: vi.fn(),
			removeItem: vi.fn(),
			removeByPrefix: vi.fn(),
		}),
	)
	return container.invoke(AudioEngine)
}

describe('AudioEngine audio graph', () => {
	beforeEach(() => {
		FakeAudioContext.created = []
		vi.stubGlobal('AudioContext', FakeAudioContext)
	})

	afterEach(() => {
		vi.unstubAllGlobals()
	})

	it('prepare() builds the context and the noise buffer but leaves the context suspended', () => {
		const sut = engine()

		sut.prepare()

		expect(FakeAudioContext.created).toHaveLength(1)
		const ctx = FakeAudioContext.created[0]
		expect(ctx.createBuffer).toHaveBeenCalledOnce()
		expect(ctx.resume).not.toHaveBeenCalled()
		expect(ctx.state).toBe('suspended')
	})

	it('unlock() after prepare() reuses the prepared context and resumes it', () => {
		const sut = engine()
		sut.prepare()

		sut.unlock()

		expect(FakeAudioContext.created).toHaveLength(1)
		expect(FakeAudioContext.created[0].resume).toHaveBeenCalledOnce()
	})

	// @spec components/infrastructure/fan/web/route/discovery "Audio unlocked within a user gesture"
	it('starts no context outside a gesture: only unlock() resumes it', () => {
		const sut = engine()

		sut.prepare()
		sut.prepare()

		expect(FakeAudioContext.created[0].resume).not.toHaveBeenCalled()
	})

	// @spec components/infrastructure/fan/web/route/discovery "Muted user taps a bubble"
	it('produces no tap or landing tone when muted', () => {
		const sut = engine()
		sut.prepare()
		sut.setMuted(true)
		sut.unlock()

		sut.playTap(120)
		sut.playLanding(120)

		expect(FakeAudioContext.created[0].createOscillator).not.toHaveBeenCalled()
		expect(FakeAudioContext.created[0].gains[0].gain.value).toBe(0)
	})

	// @spec components/infrastructure/fan/web/route/discovery "Volume preference applied"
	it('scales the output to the stored volume through the master gain', () => {
		const sut = engine({ [StorageKeys.soundVolume]: '0.3' })

		sut.prepare()

		expect(FakeAudioContext.created[0].gains[0].gain.value).toBe(0.3)
	})

	// @spec components/infrastructure/fan/web/global/guide-moment "Sound Effects off"
	it('plays no tutorial note with Sound Effects off', () => {
		const sut = engine({ [StorageKeys.soundMuted]: '1' })
		sut.unlock()

		sut.playTutorialNote(0)
		sut.playTutorialFlourish()

		for (const ctx of FakeAudioContext.created) {
			expect(ctx.createOscillator).not.toHaveBeenCalled()
		}
	})

	// @spec components/infrastructure/fan/web/global/guide-moment "No interaction yet"
	it('plays no tutorial note on a page the fan has not touched', () => {
		const sut = engine()
		sut.prepare()

		sut.playTutorialNote(0)

		const ctx = FakeAudioContext.created[0]
		expect(ctx.resume).not.toHaveBeenCalled()
		expect(ctx.createOscillator).not.toHaveBeenCalled()
	})
})

const WELCOME = 'components/infrastructure/fan/web/route/welcome'

describe('AudioEngine: a rendered sound', () => {
	beforeEach(() => {
		FakeAudioContext.created = []
		vi.stubGlobal('AudioContext', FakeAudioContext)
	})

	afterEach(() => {
		vi.useRealTimers()
		vi.unstubAllGlobals()
	})

	const clip = { duration: 4 } as AudioBuffer

	/** An engine after a tap. */
	async function unlocked(stored: Record<string, string> = {}) {
		const sut = engine(stored)
		sut.unlock()
		const ctx = FakeAudioContext.created[0]
		await ctx.resume.mock.results[0].value
		return { sut, ctx }
	}

	it('plays from a moment of the sound, through the volume of Sound Effects', async () => {
		const { sut, ctx } = await unlocked({
			[StorageKeys.soundVolume]: '0.3',
		})
		sut.playClip(clip, 1.5)
		expect(ctx.sources[0].buffer).toBe(clip)
		expect(ctx.sources[0].start).toHaveBeenCalledWith(0, expect.closeTo(1.5, 1))
		// The clip's own gain leads into the master gain.
		expect(ctx.gains[1].connect).toHaveBeenCalledWith(ctx.gains[0])
		expect(ctx.gains[0].gain.value).toBe(0.3)
	})

	it(`@spec ${WELCOME} "Slow headphones"`, async () => {
		const { sut, ctx } = await unlocked()
		ctx.outputLatency = 0.2
		sut.playClip(clip, 0)
		expect(ctx.sources[0].start).toHaveBeenCalledWith(0, expect.closeTo(0.2, 1))
	})

	it(`@spec ${WELCOME} "The finished name"`, async () => {
		const { sut, ctx } = await unlocked()
		sut.playClip(clip, 10)
		expect(ctx.sources).toEqual([])
	})

	it('fades a stopped sound out, so that it does not click', async () => {
		const { sut, ctx } = await unlocked()
		const stop = sut.playClip(clip, 0)
		stop()
		expect(ctx.gains[1].gain.linearRampToValueAtTime).toHaveBeenCalledWith(
			0,
			0.015,
		)
		expect(ctx.sources[0].stop).toHaveBeenCalledWith(0.015)
	})

	it('resumes a context the phone interrupted, and goes in by what passed since', async () => {
		const { sut, ctx } = await unlocked()
		vi.useFakeTimers()
		ctx.state = 'suspended'
		let resumed!: () => void
		ctx.resume.mockReturnValueOnce(
			new Promise<void>((resolve) => {
				resumed = resolve
			}),
		)
		sut.playClip(clip, 1)
		expect(ctx.sources).toEqual([])
		vi.advanceTimersByTime(500)
		resumed()
		await Promise.resolve()
		expect(ctx.sources[0].start).toHaveBeenCalledWith(0, expect.closeTo(1.5, 1))
	})

	it('starts nothing that was stopped while the context resumed', async () => {
		const { sut, ctx } = await unlocked()
		ctx.state = 'suspended'
		const stop = sut.playClip(clip, 0)
		stop()
		await Promise.resolve()
		await Promise.resolve()
		expect(ctx.sources).toEqual([])
	})

	it('plays nothing with Sound Effects off', async () => {
		const { sut, ctx } = await unlocked()
		sut.setMuted(true)
		sut.playClip(clip, 0)
		expect(ctx.sources).toEqual([])
	})
})

const SOUND = 'components/infrastructure/fan/web/global/sound-effects'

describe('AudioEngine: when sound is prepared', () => {
	let target: HTMLElement
	const tap = () => target.click()

	beforeEach(() => {
		FakeAudioContext.created = []
		vi.stubGlobal('AudioContext', FakeAudioContext)
		target = document.createElement('button')
		document.body.append(target)
	})

	afterEach(() => {
		target.remove()
		vi.unstubAllGlobals()
	})

	it(`@spec ${SOUND} "First tap on a screen without sounds"`, async () => {
		const stored = engine()
		const fixture = await createFixture
			.html('<button click.trigger="seen()">OK</button>')
			.component(
				class {
					public contextsAtTap = -1
					seen() {
						this.contextsAtTap = FakeAudioContext.created.length
					}
				},
			)
			.deps(Registration.instance(IAudioEngine, stored), FirstTapSoundTask)
			.build().started

		fixture.trigger.click('button')

		// Prepared in the tap, before the tap's own handler ran.
		expect(fixture.component.contextsAtTap).toBe(1)
		expect(FakeAudioContext.created[0].state).toBe('running')
		stored.playTap(0)
		fixture.trigger.click('button')
		expect(FakeAudioContext.created).toHaveLength(1)
		expect(FakeAudioContext.created[0].createOscillator).toHaveBeenCalled()
		await fixture.stop(true)
	})

	it(`@spec ${SOUND} "A fan with Sound Effects off uses the app"`, () => {
		const sut = engine({ [StorageKeys.soundMuted]: '1' })
		sut.listenForFirstTap(target)

		tap()
		const release = sut.holdCreation()
		sut.unlock()
		release()
		sut.prepare()
		sut.playTutorialNote(0)

		expect(FakeAudioContext.created).toHaveLength(0)
	})

	it(`@spec ${SOUND} "Sound Effects turned on again"`, () => {
		const sut = engine({ [StorageKeys.soundMuted]: '1' })
		sut.listenForFirstTap(target)
		tap()

		sut.setMuted(false)
		tap()
		sut.playTap(0)

		expect(FakeAudioContext.created).toHaveLength(1)
		expect(FakeAudioContext.created[0].createOscillator).toHaveBeenCalled()
	})

	it('creates what was asked for while held at the last release', () => {
		const sut = engine()
		const first = sut.holdCreation()
		const second = sut.holdCreation()
		sut.prepare()

		first()
		first()
		expect(FakeAudioContext.created).toHaveLength(0)
		second()

		expect(FakeAudioContext.created).toHaveLength(1)
	})

	it('creates nothing at a release when nothing asked', () => {
		const sut = engine()

		sut.holdCreation()()

		expect(FakeAudioContext.created).toHaveLength(0)
	})
})

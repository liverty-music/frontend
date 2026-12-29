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

/**
 * The line on the LED wall and the creation of the audio context, which stops
 * the page while the browser opens the audio device. The engine is the real
 * one, over a stand-in Web Audio; the words and their timing are in
 * tutorial-rig.stories.ts.
 */
import { INode, Registration } from 'aurelia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { TutorialRig } from '../../src/components/tutorial-rig/tutorial-rig'
import { IAnimationPreference } from '../../src/services/animation-preference'
import { IAudioEngine } from '../../src/services/audio-engine'
import { createTestContainer } from '../helpers/create-container'
import { FakeAudioContext } from '../helpers/fake-audio-context'

const GUIDE = 'components/infrastructure/fan/web/global/guide-moment'
// Longer than any of these lines takes to be written.
const WHOLE_LINE_MS = 3000

describe('TutorialRig: the line does not stop for sound', () => {
	let sut: TutorialRig
	let audio: IAudioEngine
	const written = () => sut.count === sut.spoken.replace(/\s/g, '').length

	beforeEach(() => {
		vi.useFakeTimers()
		FakeAudioContext.created = []
		vi.stubGlobal('AudioContext', FakeAudioContext)
		const container = createTestContainer(
			Registration.instance(INode, document.createElement('div')),
			Registration.instance(IAnimationPreference, {
				reducedMotion: false,
			} as IAnimationPreference),
		)
		sut = container.invoke(TutorialRig)
		audio = container.get(IAudioEngine)
		sut.text = 'タップして\nフォロー'
	})

	afterEach(() => {
		vi.useRealTimers()
		vi.unstubAllGlobals()
		localStorage.clear()
	})

	it(`@spec ${GUIDE} "A line is written for a fan who has not tapped"`, async () => {
		sut.attached()
		await vi.advanceTimersByTimeAsync(500)
		// The Discovery timer, while the line is being written.
		audio.prepare()
		expect(written()).toBe(false)
		expect(FakeAudioContext.created).toHaveLength(0)

		await vi.advanceTimersByTimeAsync(WHOLE_LINE_MS)

		expect(written()).toBe(true)
		expect(FakeAudioContext.created).toHaveLength(1)
	})

	it(`@spec ${GUIDE} "The fan taps the LED wall"`, async () => {
		sut.attached()
		await vi.advanceTimersByTimeAsync(500)

		sut.complete()

		expect(written()).toBe(true)
		expect(FakeAudioContext.created).toHaveLength(1)
	})

	it(`@spec ${GUIDE} "The fan taps the LED wall" (the field still bleeds in)`, async () => {
		const entranceOver = audio.holdCreation()
		sut.attached()
		await vi.advanceTimersByTimeAsync(500)

		sut.complete()
		expect(FakeAudioContext.created).toHaveLength(0)
		entranceOver()

		expect(FakeAudioContext.created).toHaveLength(1)
	})

	it('lets go of sound when it leaves mid-line', async () => {
		sut.attached()
		audio.prepare()

		sut.detaching()

		expect(FakeAudioContext.created).toHaveLength(1)
	})
})

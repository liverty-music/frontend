import { afterEach, describe, expect, it } from 'vitest'

import { TutorialScreen } from './tutorial-screen'

const SPEC = 'components/infrastructure/fan/web/global/guide-moment'

/** An element whose box starts `top` px down the screen. */
const targetAt = (top: number, height = 100): Element =>
	({
		getBoundingClientRect: () => ({ top, height, bottom: top + height }),
	}) as unknown as Element

describe('TutorialScreen wall placement', () => {
	const initialHeight = window.innerHeight

	afterEach(() => {
		window.innerHeight = initialHeight
	})

	it(`@spec ${SPEC} "The words do not cover the target": a target that fills the screen keeps the wall above it`, () => {
		window.innerHeight = 800
		const sut = new TutorialScreen()
		sut.variant = 'inside'
		sut.target = targetAt(132, 650)

		sut.attached()

		// The wall ends where the target begins, whatever the screen's height.
		expect(sut.place).toBe('above')
		expect(sut.clearance).toBe(800 - 132)
		sut.detaching()
	})

	it(`@spec ${SPEC} "The words do not cover the target": the wall follows a change of the screen's height`, () => {
		window.innerHeight = 800
		const sut = new TutorialScreen()
		sut.variant = 'inside'
		sut.target = targetAt(132, 650)
		sut.attached()

		// The phone turns, or the keyboard opens.
		window.innerHeight = 500
		window.dispatchEvent(new Event('resize'))

		expect(sut.clearance).toBe(500 - 132)

		// Gone with the screen: nothing listens any more.
		sut.detaching()
		window.innerHeight = 900
		window.dispatchEvent(new Event('resize'))
		expect(sut.clearance).toBe(500 - 132)
	})

	it('puts the wall in the half the target is not in', () => {
		window.innerHeight = 800
		const sut = new TutorialScreen()
		sut.target = targetAt(600)
		sut.attached()
		expect(sut.place).toBe('start')

		sut.target = targetAt(100)
		window.dispatchEvent(new Event('resize'))
		expect(sut.place).toBe('end')
		sut.detaching()
	})
})

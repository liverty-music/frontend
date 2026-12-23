import { describe, expect, it } from 'vitest'

import { OpeningClock } from './opening-clock'

describe('OpeningClock', () => {
	it('counts the seconds since the film started', () => {
		const clock = new OpeningClock()
		clock.restart(1000)
		expect(clock.time(1000)).toBe(0)
		expect(clock.time(3500)).toBe(2.5)
	})

	it('stands still while the film is held and goes on from there', () => {
		const clock = new OpeningClock()
		clock.restart(0)
		clock.hold(1500)
		expect(clock.time(11_500)).toBe(1.5)
		clock.run(11_500)
		expect(clock.time(11_500)).toBe(1.5)
		expect(clock.time(12_000)).toBe(2)
	})

	it('keeps its time when it is held or run twice', () => {
		const clock = new OpeningClock()
		clock.restart(0)
		clock.run(500)
		expect(clock.time(1000)).toBe(1)
		clock.hold(1000)
		clock.hold(2000)
		expect(clock.time(3000)).toBe(1)
	})

	it('starts over', () => {
		const clock = new OpeningClock()
		clock.restart(0)
		clock.hold(2000)
		clock.restart(5000)
		expect(clock.time(5250)).toBe(0.25)
	})
})

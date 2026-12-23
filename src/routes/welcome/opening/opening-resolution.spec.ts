import { describe, expect, it } from 'vitest'

import { OpeningClock } from './opening-clock'
import { OPENING_FILMS } from './opening-film'
import { filmEnd } from './opening-films'
import { OpeningResolution, pictureRatio } from './opening-resolution'

/**
 * Plays a film on a device that needs `drawing` ms for a picture at full
 * resolution (less at a lower one, in step with its pixels) behind a display
 * that refreshes every `refresh` ms.
 */
function play(seconds: number, drawing: number, refresh: number) {
	const clock = new OpeningClock()
	const resolution = new OpeningResolution()
	const history: { time: number; wall: number; scale: number }[] = []
	let now = 0
	clock.restart(now)
	while (now < seconds * 1000) {
		const took = drawing * resolution.scale ** 2
		const interval = Math.ceil(took / refresh - 1e-9) * refresh
		now += interval
		history.push({
			time: clock.time(now),
			wall: now / 1000,
			scale: resolution.scale,
		})
		if (clock.time(now) > 0.4) resolution.drew(interval)
	}
	return history
}

describe('OpeningResolution', () => {
	// @spec components/infrastructure/fan/web/route/welcome "A slow device"
	it('lowers the resolution on a slow device, and the film keeps its time', () => {
		const history = play(4, 30, 1000 / 60)
		expect(history.at(-1)!.scale).toBeLessThan(0.8)
		// Fast enough again: a picture for every refresh.
		const [before, last] = history.slice(-2)
		expect((last.wall - before.wall) * 1000).toBeCloseTo(1000 / 60, 0)
		for (const { time, wall } of history) expect(time).toBeCloseTo(wall)
		for (const film of OPENING_FILMS) {
			const complete = history.find(({ time }) => time >= filmEnd(film))
			expect(complete!.wall).toBeLessThan(4)
		}
	})

	it('reaches a playable resolution within 4 seconds on a very slow device', () => {
		const last = play(4, 150, 1000 / 60).at(-1)!
		expect(150 * last.scale ** 2).toBeLessThan(30)
	})

	// @spec components/infrastructure/fan/web/route/welcome "A slow display"
	it('gives a slow display its full resolution back within 5 seconds and keeps it', () => {
		const history = play(60, 10, 1000 / 40)
		expect(history.some(({ scale }) => scale < 1)).toBe(true)
		for (const { wall, scale } of history) {
			if (wall >= 5) expect(scale).toBe(1)
		}
	})

	it('judges a later slowdown on its own, not by the steps that helped before', () => {
		const resolution = new OpeningResolution()
		const window = (interval: number): void => {
			for (let i = 0; i < 24; i++) resolution.drew(interval)
		}
		// Two steps make the device fast enough.
		window(33.3)
		window(33.3)
		window(16.7)
		const enough = resolution.scale
		// Much later it gets warm and needs one more step, which helps after a while.
		window(33.3)
		window(33.3)
		expect(resolution.scale).toBeLessThan(enough)
	})

	it('keeps the full resolution on a fast device', () => {
		expect(play(10, 10, 1000 / 60).every(({ scale }) => scale === 1)).toBe(true)
	})

	it('goes no lower than about 0.4 of the resolution', () => {
		// The gain of every three steps is enough, so the steps go on.
		const scale = play(60, 400, 1).at(-1)!.scale
		expect(scale).toBeGreaterThan(0.36)
		expect(scale).toBeLessThan(0.46)
	})

	it('ignores a single long gap, not a device that is always that slow', () => {
		const resolution = new OpeningResolution()
		for (let i = 0; i < 48; i++) resolution.drew(i === 10 ? 900 : 16.7)
		expect(resolution.scale).toBe(1)
		const scales = Array.from({ length: 8 }, () => {
			resolution.drew(300)
			return resolution.scale
		})
		expect(Math.min(...scales)).toBeLessThan(1)
	})
})

describe('pictureRatio', () => {
	it("draws at the device's pixel ratio, at most 1.75", () => {
		expect(pictureRatio(400, 800, 1, 1)).toBe(1)
		expect(pictureRatio(400, 800, 3, 1)).toBe(1.75)
		expect(pictureRatio(400, 800, 3, 0.5)).toBe(0.875)
	})

	it('draws at most 2.1 million pixels', () => {
		const ratio = pictureRatio(3840, 2160, 2, 1)
		expect(3840 * ratio * (2160 * ratio)).toBeCloseTo(2.1e6, 0)
	})
})

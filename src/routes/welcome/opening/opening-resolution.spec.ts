import { describe, expect, it } from 'vitest'

import { OpeningClock } from './opening-clock'
import { OPENING_FILMS } from './opening-film'
import { filmEnd } from './opening-films'
import { OpeningResolution, pictureRatio } from './opening-resolution'

/**
 * Plays a film on a device that needs `drawing` ms for a picture at full
 * resolution (less at a lower one, in step with its pixels) behind a display
 * that refreshes every `refresh` ms. While the app starts, for `busy` ms, every
 * picture is held up by `heldUp` ms more.
 */
function play(
	seconds: number,
	drawing: number,
	refresh: number,
	{ busy = 0, heldUp = 0 } = {},
) {
	const clock = new OpeningClock()
	const resolution = new OpeningResolution()
	const history: { time: number; wall: number; scale: number }[] = []
	let now = 0
	clock.restart(now)
	while (now < seconds * 1000) {
		const took = drawing * resolution.scale ** 2
		const late = now < busy ? heldUp : 0
		const interval = Math.ceil((took + late) / refresh - 1e-9) * refresh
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

	// @spec components/infrastructure/fan/web/route/welcome "A slow display"
	it.each([600, 2000])(
		'gives a slow display its full resolution back after %i ms of a busy start',
		(busy) => {
			// The pictures come twice as late while the app starts.
			const history = play(60, 10, 1000 / 40, { busy, heldUp: 25 })
			for (const { wall, scale } of history) {
				if (wall >= 5) expect(scale).toBe(1)
			}
		},
	)

	// @spec components/infrastructure/fan/web/route/welcome "A busy start"
	it.each([20, 60, 150])(
		'gives the full resolution back 5 seconds after a busy start (%i ms late)',
		(heldUp) => {
			const history = play(30, 10, 1000 / 60, { busy: 2000, heldUp })
			expect(history.some(({ scale }) => scale < 1)).toBe(true)
			for (const { wall, scale } of history) {
				if (wall >= 7) expect(scale).toBe(1)
			}
		},
	)

	it('keeps the resolution a slow device can draw at the pace of a slow display', () => {
		// 30 ms at full resolution and 20 ms at 0.82, which 40 Hz has time for.
		const { scale } = play(12, 30, 1000 / 40).at(-1)!
		expect(scale).toBeCloseTo(0.82)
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

	it('is not misled by the pictures the starting app holds up', () => {
		const resolution = new OpeningResolution()
		// Every fourth picture waits for a script, as in production on 2026-12-23.
		for (let i = 0; i < 200; i++) {
			resolution.drew(i % 4 === 0 ? 180 : 18.5)
			expect(resolution.scale).toBe(1)
		}
	})

	it('is patient only after a step up that did not last', () => {
		const resolution = new OpeningResolution()
		const windows = (interval: number, count: number): void => {
			for (let i = 0; i < 24 * count; i++) resolution.drew(interval)
		}
		// A device that is busy for a moment every now and then.
		for (let minute = 0; minute < 6; minute++) {
			windows(24, 1)
			expect(resolution.scale).toBeLessThan(1)
			windows(16.7, 4)
			expect(resolution.scale).toBe(1)
			windows(16.7, 100)
		}
	})

	it('tries a sharper picture ever more rarely on a slow device', () => {
		const history = play(120, 30, 1000 / 60)
		const changes = history
			.filter(({ scale }, i) => i > 0 && scale !== history[i - 1].scale)
			.map(({ wall }) => wall)
		expect(changes.length).toBeLessThan(14)
		expect(changes.filter((wall) => wall > 20).length).toBeLessThanOrEqual(3)
		// Between the tries the pictures come in time.
		const { scale } = history.at(-1)!
		expect(30 * scale ** 2).toBeLessThan(1000 / 60)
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

	it('ignores a single long gap, not a device that is that slow for good', () => {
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

import { describe, expect, it } from 'vitest'

import {
	ENTRANCE_FADE_MS,
	ENTRANCE_FROM_SCALE,
	ENTRANCE_GLOW_LEAD_MS,
	ENTRANCE_REDUCED_FADE_MS,
	ENTRANCE_RISE_PX,
	ENTRANCE_SETTLE_MS,
	ENTRANCE_SPREAD_MS,
	entranceDelays,
	entranceFrame,
	startEntrance,
} from './bubble-entrance'

describe('entranceDelays', () => {
	// @spec components/infrastructure/fan/web/route/discovery "Cold visit"
	it('starts the first bubble at once and every one within 650 ms of it', () => {
		const delays = entranceDelays(50, false)
		expect(delays[0]).toBe(0)
		expect(Math.max(...delays)).toBeLessThan(ENTRANCE_SPREAD_MS)
	})

	// @spec components/infrastructure/fan/web/route/discovery "Cold visit"
	it('does not start the bubbles in the same frame or in a line', () => {
		const delays = entranceDelays(50, false)
		expect(new Set(delays).size).toBeGreaterThan(40)
		const ascending = delays.every((d, i) => i === 0 || d > delays[i - 1])
		expect(ascending).toBe(false)
	})

	// @spec components/infrastructure/fan/web/route/discovery "Reduced motion"
	it('makes no bubble wait under reduced motion', () => {
		expect(new Set(entranceDelays(20, true))).toEqual(new Set([0]))
	})
})

describe('entranceFrame', () => {
	// @spec components/infrastructure/fan/web/route/discovery "Cold visit"
	it('shows the glow before the body', () => {
		const early = entranceFrame(ENTRANCE_GLOW_LEAD_MS / 2, false)
		expect(early.glow).toBeGreaterThan(0.2)
		expect(early.opacity).toBe(0)
	})

	// @spec components/infrastructure/fan/web/route/discovery "Cold visit"
	it('fades the body in over 700 ms without overshoot', () => {
		let last = 0
		for (let t = 0; t <= ENTRANCE_FADE_MS; t += 10) {
			const { opacity } = entranceFrame(ENTRANCE_GLOW_LEAD_MS + t, false)
			expect(opacity).toBeGreaterThanOrEqual(last)
			expect(opacity).toBeLessThanOrEqual(1)
			last = opacity
		}
		expect(last).toBe(1)
	})

	// @spec components/infrastructure/fan/web/route/discovery "Cold visit"
	it('rises 10 px into place and grows from 82% over 900 ms with a slight overshoot', () => {
		const first = entranceFrame(ENTRANCE_GLOW_LEAD_MS, false)
		expect(first.rise).toBeCloseTo(ENTRANCE_RISE_PX)
		expect(first.scale).toBeCloseTo(ENTRANCE_FROM_SCALE)
		const peak = Math.max(
			...Array.from(
				{ length: 90 },
				(_, i) => entranceFrame(ENTRANCE_GLOW_LEAD_MS + i * 10, false).scale,
			),
		)
		expect(peak).toBeGreaterThan(1)
		expect(peak).toBeLessThan(1.05)
		const end = entranceFrame(ENTRANCE_GLOW_LEAD_MS + ENTRANCE_SETTLE_MS, false)
		expect(end.rise).toBeCloseTo(0)
		expect(end.scale).toBeCloseTo(1)
	})

	it('is over once the glow has gone and the body has settled', () => {
		const end = ENTRANCE_GLOW_LEAD_MS + ENTRANCE_SETTLE_MS
		expect(entranceFrame(end - 1, false).done).toBe(false)
		const over = entranceFrame(end, false)
		expect(over.done).toBe(true)
		expect(over.glow).toBe(0)
	})

	it('holds a waiting bubble back, unseen', () => {
		const waiting = entranceFrame(startEntrance(300).clock, false)
		expect(waiting.opacity).toBe(0)
		expect(waiting.glow).toBe(0)
		expect(waiting.done).toBe(false)
	})

	// @spec components/infrastructure/fan/web/route/discovery "Reduced motion"
	it('only fades under reduced motion, within 100 ms, without glow, rise or growth', () => {
		for (let t = 0; t <= ENTRANCE_REDUCED_FADE_MS; t += 10) {
			const f = entranceFrame(t, true)
			expect([f.scale, f.rise, f.glow]).toEqual([1, 0, 0])
		}
		expect(entranceFrame(ENTRANCE_REDUCED_FADE_MS, true)).toMatchObject({
			opacity: 1,
			done: true,
		})
	})
})

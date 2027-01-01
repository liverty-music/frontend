import { describe, expect, it } from 'vitest'

import { waitingMotion } from './opening-waiting'

const SPEC = 'components/infrastructure/fan/web/route/welcome'

/** Samples a value over `seconds`, 20 times a second. */
const over = (seconds: number, value: (time: number) => number): number[] =>
	Array.from({ length: seconds * 20 }, (_, i) => value(i / 20))

describe('the motion of the waiting pictures', () => {
	it(`@spec ${SPEC} "The waiting picture" turns Beam's record and moves its needle for as long as it waits`, () => {
		const spin = over(60, (t) => waitingMotion('beam', t, null).spin)
		expect(spin.every((s, i) => i === 0 || s > spin[i - 1])).toBe(true)
		// Each round of 3.4 seconds the needle nearly touches the record and lifts.
		for (const from of [0, 34, 51]) {
			const down = over(3.4, (t) => waitingMotion('beam', from + t, null).beat)
			expect(Math.max(...down)).toBeGreaterThan(0.85)
			expect(Math.max(...down)).toBeLessThan(1)
			expect(Math.min(...down)).toBe(0)
		}
	})

	it("tears Signal's ring now and then, and leaves it whole in between", () => {
		const bleed = over(2.7, (t) => waitingMotion('signal', t, null).bleed)
		expect(Math.max(...bleed)).toBeGreaterThan(0.8)
		expect(Math.min(...bleed)).toBeLessThan(0.02)
	})

	it('flings the record round after the tap', () => {
		const calm = waitingMotion('beam', 5, null).spin
		expect(waitingMotion('beam', 5, 0).spin).toBe(calm)
		expect(waitingMotion('beam', 5, 0.3).spin).toBeGreaterThan(calm + 1)
	})
})

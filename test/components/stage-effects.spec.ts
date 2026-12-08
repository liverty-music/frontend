// @vitest-environment node

import { describe, expect, it } from 'vitest'
import { getStageParams } from '../../src/components/artist-bubbles/stage-effects'

const CAPABILITY = 'components/infrastructure/fan/web/global/artist-bubbles'
// A bubble field 600 px tall, whose orb grows to 66 px.
const FIELD = 600

describe('getStageParams', () => {
	describe('boundary values', () => {
		it(`@spec ${CAPABILITY} "Stage parameters at zero follows"`, () => {
			const p = getStageParams(0, FIELD)
			expect(p.level).toBe(0)
			expect(p.orbRadius).toBe(24)
			expect(p.orbitalCount).toBe(0)
			expect(p.lightRayCount).toBe(0)
			expect(p.groundGlowAlpha).toBe(0)
			expect(p.shockwaveEnabled).toBe(false)
			expect(p.cometTrailEnabled).toBe(false)
			expect(p.breathAmplitude).toBe(0)
			expect(p.nebulaLayerCount).toBe(0)
			expect(p.vortexTrailLength).toBe(0)
			expect(p.beatBPM).toBe(0)
			expect(p.strobeEnabled).toBe(false)
			expect(p.orbitalTailArc).toBe(0)
			expect(p.orbitalSize).toBe(2)
		})

		it(`@spec ${CAPABILITY} "Stage parameters at one follow"`, () => {
			const p = getStageParams(1, FIELD)
			expect(p.orbRadius).toBeCloseTo(32.4, 10)
			expect(p.breathAmplitude).toBeGreaterThan(0)
			expect(p.orbitalCount).toBe(2)
			expect(p.particleVisibilityRatio).toBeGreaterThan(0.3)
			expect(p.groundGlowAlpha).toBeGreaterThan(0)
			expect(p.vortexTrailLength).toBe(2)
			expect(p.orbitalSize).toBe(4)
		})

		it(`@spec ${CAPABILITY} "Stage parameters at two follows"`, () => {
			const p = getStageParams(2, FIELD)
			expect(p.orbitalCount).toBe(5)
			expect(p.lightRayCount).toBe(2)
			expect(p.nebulaLayerCount).toBe(1)
			expect(p.beatBPM).toBeGreaterThan(0)
			expect(p.orbitalTailArc).toBeGreaterThan(0)
		})

		it(`@spec ${CAPABILITY} "Stage parameters at three follows"`, () => {
			const p = getStageParams(3, FIELD)
			expect(p.shockwaveEnabled).toBe(true)
			expect(p.cometTrailEnabled).toBe(true)
			expect(p.strobeEnabled).toBe(true)
			expect(p.vortexTrailLength).toBe(6)
			expect(p.lightRayCount).toBe(6)
		})

		it(`@spec ${CAPABILITY} "Stage parameters at four follows"`, () => {
			const p = getStageParams(4, FIELD)
			expect(p.nebulaLayerCount).toBe(3)
			expect(p.orbitalTailArc).toBe(45)
			expect(p.orbitalSize).toBe(8)
			expect(p.orbitalCount).toBe(11)
		})

		it(`@spec ${CAPABILITY} "Stage parameters at five follows (full show)"`, () => {
			const p = getStageParams(5, FIELD)
			expect(p.lightRayCount).toBeGreaterThanOrEqual(12)
			expect(p.orbitalCount).toBe(12)
			expect(p.beatBPM).toBe(2.0)
			expect(p.lightRayAlpha).toBeGreaterThanOrEqual(0.35)
			expect(p.shockwaveEnabled).toBe(true)
			expect(p.cometTrailEnabled).toBe(true)
			expect(p.strobeEnabled).toBe(true)
		})

		it(`@spec ${CAPABILITY} "Stage parameters at six or more follows"`, () => {
			const p5 = getStageParams(5, FIELD)
			const p6 = getStageParams(6, FIELD)
			expect(p6.lightRayCount).toBe(p5.lightRayCount)
			expect(p6.orbitalCount).toBe(p5.orbitalCount)
			expect(p6.beatBPM).toBe(p5.beatBPM)
			expect(p6.nebulaLayerCount).toBe(p5.nebulaLayerCount)
			expect(p6.orbitalTailArc).toBe(p5.orbitalTailArc)
			expect(p6.orbitalSize).toBe(p5.orbitalSize)
		})

		it(`@spec ${CAPABILITY} "Orb radius growth ceiling"`, () => {
			// The same 66 px at every width: the curve takes no width at all.
			expect(getStageParams(5, FIELD).orbRadius).toBeCloseTo(66, 10)
			expect(getStageParams(6, FIELD).orbRadius).toBeCloseTo(66, 10)
			expect(getStageParams(20, FIELD).orbRadius).toBeCloseTo(66, 10)
		})

		it('rises by the same step with each follow up to follow 5', () => {
			const radii = [0, 1, 2, 3, 4, 5].map(
				(n) => getStageParams(n, FIELD).orbRadius,
			)
			for (let i = 1; i < radii.length; i++) {
				expect(radii[i] - radii[i - 1]).toBeCloseTo(8.4, 10)
			}
		})

		it('never grows the orb below its 24 px seed radius on a tiny field', () => {
			for (let follows = 0; follows <= 10; follows++) {
				expect(getStageParams(follows, 100).orbRadius).toBe(24)
			}
		})

		it('should still compute valid params at 20 follows', () => {
			const p = getStageParams(20, FIELD)
			expect(p.orbRadius).toBeCloseTo(66, 10)
			expect(p.orbitalCount).toBeLessThanOrEqual(12)
			expect(p.lightRayCount).toBeLessThanOrEqual(14)
		})
	})

	describe('monotonic growth', () => {
		const counts = [0, 1, 2, 3, 4, 5, 6, 7, 8, 10, 15, 20]
		const params = counts.map((c) => getStageParams(c, FIELD))

		it('orbRadius is non-decreasing', () => {
			for (let i = 1; i < params.length; i++) {
				expect(params[i].orbRadius).toBeGreaterThanOrEqual(
					params[i - 1].orbRadius,
				)
			}
		})

		it('orbitalCount is non-decreasing', () => {
			for (let i = 1; i < params.length; i++) {
				expect(params[i].orbitalCount).toBeGreaterThanOrEqual(
					params[i - 1].orbitalCount,
				)
			}
		})

		it('lightRayCount is non-decreasing', () => {
			for (let i = 1; i < params.length; i++) {
				expect(params[i].lightRayCount).toBeGreaterThanOrEqual(
					params[i - 1].lightRayCount,
				)
			}
		})

		it('groundGlowAlpha is non-decreasing', () => {
			for (let i = 1; i < params.length; i++) {
				expect(params[i].groundGlowAlpha).toBeGreaterThanOrEqual(
					params[i - 1].groundGlowAlpha,
				)
			}
		})

		it('nebulaLayerCount is non-decreasing', () => {
			for (let i = 1; i < params.length; i++) {
				expect(params[i].nebulaLayerCount).toBeGreaterThanOrEqual(
					params[i - 1].nebulaLayerCount,
				)
			}
		})

		it('orbitalTailArc is non-decreasing', () => {
			for (let i = 1; i < params.length; i++) {
				expect(params[i].orbitalTailArc).toBeGreaterThanOrEqual(
					params[i - 1].orbitalTailArc,
				)
			}
		})

		it('orbitalSize is non-decreasing', () => {
			for (let i = 1; i < params.length; i++) {
				expect(params[i].orbitalSize).toBeGreaterThanOrEqual(
					params[i - 1].orbitalSize,
				)
			}
		})

		it('beatBPM is non-decreasing', () => {
			for (let i = 1; i < params.length; i++) {
				expect(params[i].beatBPM).toBeGreaterThanOrEqual(params[i - 1].beatBPM)
			}
		})
	})

	describe('ceiling assertions', () => {
		it('orbRadius never exceeds 120', () => {
			for (let i = 0; i <= 50; i++) {
				expect(getStageParams(i, FIELD).orbRadius).toBeLessThanOrEqual(120)
			}
		})

		it('orbitalCount never exceeds 12', () => {
			for (let i = 0; i <= 50; i++) {
				expect(getStageParams(i, FIELD).orbitalCount).toBeLessThanOrEqual(12)
			}
		})

		it('lightRayCount never exceeds 14', () => {
			for (let i = 0; i <= 50; i++) {
				expect(getStageParams(i, FIELD).lightRayCount).toBeLessThanOrEqual(14)
			}
		})

		it('groundGlowAlpha never exceeds 0.2', () => {
			for (let i = 0; i <= 50; i++) {
				expect(getStageParams(i, FIELD).groundGlowAlpha).toBeLessThanOrEqual(
					0.2,
				)
			}
		})

		it('lightRayAlpha never exceeds 0.4', () => {
			for (let i = 0; i <= 50; i++) {
				expect(getStageParams(i, FIELD).lightRayAlpha).toBeLessThanOrEqual(0.4)
			}
		})

		it('nebulaLayerCount never exceeds 3', () => {
			for (let i = 0; i <= 50; i++) {
				expect(getStageParams(i, FIELD).nebulaLayerCount).toBeLessThanOrEqual(3)
			}
		})

		it('nebulaAlpha never exceeds 0.25', () => {
			for (let i = 0; i <= 50; i++) {
				expect(getStageParams(i, FIELD).nebulaAlpha).toBeLessThanOrEqual(0.25)
			}
		})

		it('orbitalTailArc never exceeds 45', () => {
			for (let i = 0; i <= 50; i++) {
				expect(getStageParams(i, FIELD).orbitalTailArc).toBeLessThanOrEqual(45)
			}
		})

		it('orbitalSize never exceeds 8', () => {
			for (let i = 0; i <= 50; i++) {
				expect(getStageParams(i, FIELD).orbitalSize).toBeLessThanOrEqual(8)
			}
		})

		it('beatBPM never exceeds 2.0', () => {
			for (let i = 0; i <= 50; i++) {
				expect(getStageParams(i, FIELD).beatBPM).toBeLessThanOrEqual(2.0)
			}
		})
	})

	describe('full show at follow 5', () => {
		it('follow 5 and follow 6 should have same capped values', () => {
			const p5 = getStageParams(5, FIELD)
			const p6 = getStageParams(6, FIELD)

			expect(p6.orbitalCount).toBe(p5.orbitalCount)
			expect(p6.lightRayCount).toBe(p5.lightRayCount)
			expect(p6.beatBPM).toBe(p5.beatBPM)
			expect(p6.nebulaLayerCount).toBe(p5.nebulaLayerCount)
			expect(p6.orbitalTailArc).toBe(p5.orbitalTailArc)
			expect(p6.orbitalSize).toBe(p5.orbitalSize)
			expect(p6.lightRayAlpha).toBe(p5.lightRayAlpha)
			expect(p6.vortexTrailLength).toBe(p5.vortexTrailLength)
		})
	})

	describe('determinism', () => {
		it(`@spec ${CAPABILITY} "Stage params are deterministic"`, () => {
			const a = getStageParams(5, FIELD)
			const b = getStageParams(5, FIELD)
			expect(a).toEqual(b)
		})
	})
})

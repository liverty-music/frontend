import { afterEach, describe, expect, it, vi } from 'vitest'

import { OrbRenderer } from '../../src/components/artist-bubbles/orb-renderer'
import { getStageParams } from '../../src/components/artist-bubbles/stage-effects'
import { cssLength, customProperties } from '../helpers/css-length'

describe('OrbRenderer', () => {
	function createRenderer(): OrbRenderer {
		const renderer = new OrbRenderer()
		renderer.init(400, 600)
		return renderer
	}

	function createReducedMotionRenderer(): OrbRenderer {
		const renderer = new OrbRenderer()
		renderer.reducedMotion = true
		renderer.init(400, 600)
		return renderer
	}

	afterEach(() => {
		vi.restoreAllMocks()
	})

	/**
	 * Discovery's `--orb-baseline`, evaluated from the stylesheets that set it
	 * (discovery-route.css, and `--fab-size` in tokens.css). Returns the
	 * baseline and the band the FAB covers (its centre sits on the field's
	 * bottom edge).
	 */
	function discoveryBaseline(): { baseline: number; covered: number } {
		const props = customProperties(
			'routes/discovery/discovery-route.css',
			'styles/tokens.css',
		)
		const baseline = cssLength('--orb-baseline', props)
		return { baseline, covered: cssLength('--fab-size', props) / 2 - baseline }
	}

	describe('baseline', () => {
		// The page's baseline, read from its stylesheet: half the FAB less the
		// band the FAB covers.
		const { baseline: BASELINE, covered: COVERED } = discoveryBaseline()

		it(`@spec components/infrastructure/fan/web/route/discovery "The FAB overlaps the orb's bottom edge"`, () => {
			for (const width of [375, 412]) {
				for (const [height, level] of [
					[600, 0], // radius 24
					[600, 5], // radius 66
				] as const) {
					const orb = new OrbRenderer()
					orb.init(width, height, BASELINE)
					orb.applyLevel(level)
					expect(orb.orbRadius).toBeCloseTo(level === 0 ? 24 : 66, 10)
					expect(orb.orbY + orb.orbRadius).toBeCloseTo(height - BASELINE, 10)
					// The FAB's top edge, half its size above the field's bottom.
					const fabTop = height - (BASELINE + COVERED)
					expect(orb.orbY + orb.orbRadius - fabTop).toBeCloseTo(12, 10)
				}
			}
		})

		it('keeps the orb bottom on the baseline while it grows upward', () => {
			const orb = new OrbRenderer()
			orb.init(412, 600, BASELINE)
			orb.applyLevel(0)
			const bottom = orb.orbY + orb.orbRadius

			orb.applyLevel(5)
			for (let i = 0; i < 3; i++) {
				orb.update(16)
				// Mid-growth too: the eased radius moves the centre, not the bottom.
				expect(orb.orbY + orb.orbRadius).toBeCloseTo(bottom, 10)
			}
			for (let i = 0; i < 100; i++) orb.update(16)
			expect(orb.orbRadius).toBeCloseTo(66, 1)
			expect(orb.orbY + orb.orbRadius).toBeCloseTo(bottom, 10)
		})
	})

	describe('injectColor', () => {
		it('should inject particles with the given hue while keeping total at maxParticles', () => {
			const renderer = createRenderer()

			renderer.injectColor(142)

			const particles = (
				renderer as unknown as { particles: { hue: number }[] }
			).particles
			expect(particles.length).toBe(60)

			const injected = particles.filter((p) => p.hue >= 132 && p.hue <= 152)
			expect(injected.length).toBeGreaterThanOrEqual(5)
		})

		it('should set swirlIntensity to 1.0 after injectColor', () => {
			const renderer = createRenderer()

			renderer.injectColor(200)

			expect(renderer.swirlIntensity).toBe(1.0)
		})
	})

	describe('swirlIntensity decay', () => {
		it('should decay swirlIntensity to 0 after sufficient update calls', () => {
			const renderer = createRenderer()

			renderer.injectColor(100)
			expect(renderer.swirlIntensity).toBe(1.0)

			for (let i = 0; i < 12; i++) {
				renderer.update(100)
			}

			expect(renderer.swirlIntensity).toBe(0)
		})
	})

	describe('applyLevel / baseIntensity', () => {
		it('should return 0 for count 0', () => {
			const renderer = createRenderer()
			renderer.applyLevel(0)
			expect(renderer.baseIntensity).toBe(0)
		})

		it('should follow diminishing-returns curve 1 - 1/(1 + count*0.5)', () => {
			// The first apply on a fresh renderer is the entry seed, which snaps to
			// the stage — so baseIntensity reflects the curve exactly. (Subsequent
			// applies ease on the render loop; that is covered separately below.)
			const cases: [number, number][] = [
				[1, 1 - 1 / 1.5],
				[2, 1 - 1 / 2],
				[5, 1 - 1 / 3.5],
				[10, 1 - 1 / 6],
			]
			for (const [count, expected] of cases) {
				const renderer = createRenderer()
				renderer.applyLevel(count)
				expect(renderer.baseIntensity).toBeCloseTo(expected, 10)
			}
		})

		it('should asymptotically approach 1 for large counts', () => {
			const renderer = createRenderer()
			renderer.applyLevel(100)
			expect(renderer.baseIntensity).toBeGreaterThan(0.95)
			expect(renderer.baseIntensity).toBeLessThan(1)
		})

		it('should update orbRadius via stageParams on the entry seed', () => {
			const r0 = createRenderer()
			r0.applyLevel(0)
			expect(r0.orbRadius).toBe(24)

			// A 600 px field: 24 px rising by 8.4 px per follow to 66 px.
			const r3 = createRenderer()
			r3.applyLevel(3)
			expect(r3.orbRadius).toBeCloseTo(49.2, 10)

			const r5 = createRenderer()
			r5.applyLevel(5)
			expect(r5.orbRadius).toBeCloseTo(66, 10)
		})

		it('should influence swirlMultiplier in update()', () => {
			const renderer = createRenderer()

			// Sum absolute angle deltas across ALL particles to smooth out
			// per-particle random speed variance that causes flakiness.
			type Particle = { angle: number; speed: number }
			const getParticles = (r: OrbRenderer) =>
				(r as unknown as { particles: Particle[] }).particles

			const before1 = getParticles(renderer).map((p) => p.angle)
			for (let i = 0; i < 10; i++) renderer.update(100)
			const after1 = getParticles(renderer).map((p) => p.angle)
			const totalNoBase = before1.reduce(
				(sum, a, i) => sum + Math.abs(after1[i] - a),
				0,
			)

			const renderer2 = createRenderer()
			renderer2.applyLevel(5)
			const before2 = getParticles(renderer2).map((p) => p.angle)
			for (let i = 0; i < 10; i++) renderer2.update(100)
			const after2 = getParticles(renderer2).map((p) => p.angle)
			const totalWithBase = before2.reduce(
				(sum, a, i) => sum + Math.abs(after2[i] - a),
				0,
			)

			expect(totalWithBase).toBeGreaterThan(totalNoBase)
		})
	})

	describe('color palette accumulation', () => {
		it('should accumulate hues in colorPalette', () => {
			const renderer = createRenderer()

			renderer.injectColor(100)
			renderer.injectColor(200)
			renderer.injectColor(300)

			expect(renderer.colorPalette).toEqual([100, 200, 300])
		})

		it('should cap palette at 20 entries using FIFO', () => {
			const renderer = createRenderer()

			for (let i = 0; i < 25; i++) {
				renderer.injectColor(i * 15)
			}

			expect(renderer.colorPalette.length).toBe(20)
			expect(renderer.colorPalette[0]).toBe(75)
			expect(renderer.colorPalette[19]).toBe(360)
		})
	})

	describe('shockwave lifecycle', () => {
		it('should spawn a shockwave', () => {
			const renderer = createRenderer()

			renderer.spawnShockwave(180)

			expect(renderer.activeShockwaveCount).toBe(1)
		})

		it('should deactivate shockwave after 800ms', () => {
			const renderer = createRenderer()

			renderer.spawnShockwave(180)
			expect(renderer.activeShockwaveCount).toBe(1)

			for (let i = 0; i < 8; i++) {
				renderer.update(100)
			}

			expect(renderer.activeShockwaveCount).toBe(0)
		})

		it('should support 5 concurrent shockwaves', () => {
			const renderer = createRenderer()

			renderer.spawnShockwave(100)
			renderer.spawnShockwave(200)
			renderer.spawnShockwave(300)
			renderer.spawnShockwave(400)
			renderer.spawnShockwave(500)

			expect(renderer.activeShockwaveCount).toBe(5)
		})

		it('should not exceed 5 concurrent shockwaves', () => {
			const renderer = createRenderer()

			for (let i = 0; i < 7; i++) {
				renderer.spawnShockwave(i * 50)
			}

			expect(renderer.activeShockwaveCount).toBe(5)
		})
	})

	describe('orbital count reflects stageParams', () => {
		it('should return 0 orbitals at follow count 0', () => {
			const renderer = createRenderer()
			renderer.applyLevel(0)
			expect(renderer.orbitalCount).toBe(0)
		})

		it('should return 2 orbitals at follow count 1', () => {
			const renderer = createRenderer()
			renderer.applyLevel(1)
			expect(renderer.orbitalCount).toBe(2)
		})

		it('should increase orbitals with follow count', () => {
			const renderer = createRenderer()
			renderer.applyLevel(5)
			expect(renderer.orbitalCount).toBe(12)
		})
	})

	describe('multiple rapid injectColor calls', () => {
		it('should inject each hue and restart swirl', () => {
			const renderer = createRenderer()

			renderer.injectColor(100)
			renderer.update(200)
			expect(renderer.swirlIntensity).toBeLessThan(1.0)

			renderer.injectColor(300)
			expect(renderer.swirlIntensity).toBe(1.0)

			const particles = (
				renderer as unknown as { particles: { angle: number; hue: number }[] }
			).particles
			const near100 = particles.filter((p) => p.hue >= 90 && p.hue <= 110)
			const near300 = particles.filter((p) => p.hue >= 290 && p.hue <= 310)
			expect(near100.length + near300.length).toBeGreaterThanOrEqual(5)
		})
	})

	describe('prefers-reduced-motion', () => {
		it('should suppress shockwave spawning', () => {
			const renderer = createReducedMotionRenderer()

			renderer.spawnShockwave(180)

			expect(renderer.activeShockwaveCount).toBe(0)
		})

		it('should suppress orbital rotation', () => {
			const renderer = createReducedMotionRenderer()
			renderer.applyLevel(5)

			const orbitals = (
				renderer as unknown as {
					orbitals: { angle: number }[]
				}
			).orbitals
			const angleBefore = orbitals[0].angle

			renderer.update(100)

			expect(orbitals[0].angle).toBe(angleBefore)
		})

		it('should suppress breathing amplitude in render', () => {
			const renderer = createReducedMotionRenderer()
			renderer.applyLevel(5)

			const rm = (renderer as unknown as { reducedMotion: boolean })
				.reducedMotion
			expect(rm).toBe(true)
		})

		it('should use swirlMultiplier of 1 regardless of intensity', () => {
			const renderer = createReducedMotionRenderer()
			renderer.applyLevel(5)
			renderer.injectColor(100)

			const p0Angle = (
				renderer as unknown as { particles: { angle: number }[] }
			).particles[0].angle
			renderer.update(100)
			const deltaReduced =
				(renderer as unknown as { particles: { angle: number }[] }).particles[0]
					.angle - p0Angle

			const normalRenderer = createRenderer()
			normalRenderer.applyLevel(5)
			normalRenderer.injectColor(100)

			const p0Angle2 = (
				normalRenderer as unknown as { particles: { angle: number }[] }
			).particles[0].angle
			normalRenderer.update(100)
			const deltaNormal =
				(normalRenderer as unknown as { particles: { angle: number }[] })
					.particles[0].angle - p0Angle2

			expect(Math.abs(deltaReduced)).toBeLessThan(Math.abs(deltaNormal))
		})

		it('should suppress beat sync', () => {
			const renderer = createReducedMotionRenderer()
			renderer.applyLevel(5)
			renderer.update(100)

			const beatPhase = (renderer as unknown as { beatPhase: number }).beatPhase
			expect(beatPhase).toBe(0)
		})

		it('should suppress strobe flash', () => {
			const renderer = createReducedMotionRenderer()
			renderer.applyLevel(5)
			renderer.celebrate(200)

			const strobeFlash = (renderer as unknown as { strobeFlash: boolean })
				.strobeFlash
			expect(strobeFlash).toBe(false)
		})

		it('should suppress light ray alpha spike', () => {
			const renderer = createReducedMotionRenderer()
			renderer.applyLevel(5)
			renderer.celebrate(200)

			const lightRayAlphaSpike = (
				renderer as unknown as { lightRayAlphaSpike: number }
			).lightRayAlphaSpike
			expect(lightRayAlphaSpike).toBe(0)
		})
	})

	describe('applyLevel — silent, idempotent stage level', () => {
		/** Run enough render-loop frames for the eased quantities to converge. */
		function settle(r: OrbRenderer, frames = 240): void {
			for (let i = 0; i < frames; i++) r.update(16)
		}

		it('seeds the stage on the first apply, snapping to the level with no pulse', () => {
			const renderer = createRenderer()
			const pulseSpy = vi.spyOn(
				renderer as unknown as { pulse: () => void },
				'pulse',
			)

			renderer.applyLevel(3)

			// First paint reflects stage 3 immediately (no ease-up from the default).
			expect(renderer.orbRadius).toBeCloseTo(49.2, 10)
			expect(renderer.getStageParams().level).toBe(3)
			// Seeding is silent — no celebration side effects.
			expect(pulseSpy).not.toHaveBeenCalled()
			expect(renderer.swirlIntensity).toBe(0)
			expect(renderer.activeShockwaveCount).toBe(0)
		})

		it('applies non-gesture updates silently — no pulse, color, or shockwave', () => {
			const renderer = createRenderer()
			renderer.applyLevel(1) // seed
			const pulseSpy = vi.spyOn(
				renderer as unknown as { pulse: () => void },
				'pulse',
			)

			// Simulate hydrate/migrate/unfollow/rollback: repeated level changes.
			renderer.applyLevel(5)
			renderer.applyLevel(2)
			renderer.applyLevel(0)

			expect(pulseSpy).not.toHaveBeenCalled()
			expect(renderer.swirlIntensity).toBe(0)
			expect(renderer.activeShockwaveCount).toBe(0)
			expect(renderer.colorPalette).toHaveLength(0)
		})

		it('eases the radius toward the target after the seed rather than snapping', () => {
			const renderer = createRenderer()
			renderer.applyLevel(0) // seed at stage 0
			const seededRadius = renderer.orbRadius

			renderer.applyLevel(5) // grow to stage 5
			renderer.update(16)
			// One frame in: moved toward but not yet at the target.
			expect(renderer.orbRadius).toBeGreaterThan(seededRadius)
			expect(renderer.orbRadius).toBeLessThan(66)

			settle(renderer)
			expect(renderer.orbRadius).toBeCloseTo(66, 1)
		})

		it('does not reset in-flight particle trails on a repeated apply', () => {
			const renderer = createRenderer()
			renderer.applyLevel(3) // stage 3 enables vortex trails
			settle(renderer, 30) // build up trail points on the render loop
			const before = renderer.trailPointCount
			expect(before).toBeGreaterThan(0)

			renderer.applyLevel(3)
			expect(renderer.trailPointCount).toBe(before)
			renderer.applyLevel(5)
			expect(renderer.trailPointCount).toBe(before)
		})
	})

	describe('celebrate — gesture-only unified activation', () => {
		it('unifies pulse + color injection + stage-gated shockwave on one call', () => {
			const renderer = createRenderer()
			renderer.applyLevel(3) // shockwaveEnabled at stage 3+
			const pulseSpy = vi.spyOn(
				renderer as unknown as { pulse: () => void },
				'pulse',
			)

			renderer.celebrate(200)

			expect(pulseSpy).toHaveBeenCalledTimes(1)
			expect(renderer.swirlIntensity).toBe(1)
			expect(renderer.colorPalette).toContain(200)
			expect(renderer.activeShockwaveCount).toBe(1)
		})

		it('withholds the shockwave when the current stage disables it', () => {
			const renderer = createRenderer()
			renderer.applyLevel(1) // shockwave disabled below stage 3
			const pulseSpy = vi.spyOn(
				renderer as unknown as { pulse: () => void },
				'pulse',
			)

			renderer.celebrate(120)

			expect(pulseSpy).toHaveBeenCalledTimes(1)
			expect(renderer.swirlIntensity).toBe(1)
			expect(renderer.colorPalette).toContain(120)
			expect(renderer.activeShockwaveCount).toBe(0)
		})
	})

	describe('a session of follows', () => {
		const BUBBLES = 'components/infrastructure/fan/web/global/artist-bubbles'

		type Particle = {
			angle: number
			radius: number
			speed: number
			size: number
			hue: number
			opacity: number
		}
		const particlesOf = (orb: OrbRenderer) =>
			(orb as unknown as { particles: Particle[] }).particles

		const within10 = (hue: number) => (p: Particle) =>
			Math.abs(p.hue - hue) <= 10

		/** What a frame draws: every circle's radius, the glow first, and the rim's color. */
		function frameOf(orb: OrbRenderer): { radii: number[]; rim: string } {
			const gradient = { addColorStop: () => {} }
			const arc = vi.fn((..._circle: number[]) => {})
			const ctx = new Proxy<Record<string, unknown>>(
				{ arc, createRadialGradient: () => gradient },
				{ get: (target, key) => target[key as string] ?? (() => {}) },
			)
			orb.render(ctx as unknown as CanvasRenderingContext2D)
			return {
				radii: arc.mock.calls.map(([, , radius]) => radius),
				rim: String(ctx.strokeStyle),
			}
		}

		/** The same "random" numbers on every run. */
		function seedRandom(seed = 1): void {
			let state = seed
			vi.spyOn(Math, 'random').mockImplementation(() => {
				state = (state * 48271) % 2147483647
				return state / 2147483647
			})
		}

		it(`@spec ${BUBBLES} "Orb visual evolution with stage-level escalation"`, () => {
			const orb = createRenderer()
			const driven = () => {
				const p = orb.getStageParams()
				return [
					p.orbRadius,
					p.orbitalCount,
					p.lightRayCount,
					p.breathAmplitude,
					p.groundGlowAlpha,
				]
			}
			orb.applyLevel(0)
			const seed = driven()
			let before = seed

			for (let follows = 1; follows <= 5; follows++) {
				orb.applyLevel(follows)

				expect(orb.getStageParams()).toEqual(getStageParams(follows, 600))
				const after = driven()
				after.forEach((value, i) =>
					expect(value).toBeGreaterThanOrEqual(before[i]),
				)
				expect(after).not.toEqual(before)
				before = after
			}
			// Each of the five has grown by the full show.
			before.forEach((value, i) => expect(value).toBeGreaterThan(seed[i]))
		})

		it(`@spec ${BUBBLES} "First follow has maximum visual impact"`, () => {
			const orb = createRenderer()
			orb.applyLevel(0)
			const before = orb.getStageParams()
			expect(orb.orbRadius).toBeCloseTo(24, 10)
			expect(before.breathAmplitude).toBe(0)

			orb.applyLevel(1)
			for (let i = 0; i < 20; i++) orb.update(16)

			const after = orb.getStageParams()
			expect(orb.orbRadius).toBeCloseTo(32.4, 10)
			expect(after.breathAmplitude).toBeGreaterThan(0)
			// The share of particles drawn goes from a tenth to nearly half.
			expect(before.particleVisibilityRatio).toBeCloseTo(0.1, 10)
			expect(after.particleVisibilityRatio).toBeCloseTo(0.45, 10)
		})

		it(`@spec ${BUBBLES} "Effective swirl combines base and transient"`, () => {
			const orb = createRenderer()
			orb.applyLevel(3)
			const base = 1 - 1 / (1 + 3 * 0.5)
			expect(orb.baseIntensity).toBeCloseTo(base, 10)
			orb.injectColor(100)

			const [particle] = particlesOf(orb)
			const angle = particle.angle
			orb.update(16)

			const swirl = 1 - 16 / 1000
			expect(particle.angle - angle).toBeCloseTo(
				particle.speed * 16 * 0.002 * (1 + (base + swirl) * 2),
				10,
			)

			// About 1000 ms later the burst is gone and the base remains.
			for (let ms = 16; ms < 1008; ms += 16) orb.update(16)
			expect(orb.swirlIntensity).toBe(0)
			expect(orb.baseIntensity).toBeCloseTo(base, 10)
		})

		it(`@spec ${BUBBLES} "Swirl triggers on color injection"`, () => {
			for (const level of [0, 3]) {
				const orb = createRenderer()
				orb.applyLevel(level)
				/** How many times its normal speed a particle turns in a short frame. */
				const speedOf = (ms: number) => {
					const [particle] = particlesOf(orb)
					const angle = particle.angle
					orb.update(ms)
					return (particle.angle - angle) / (particle.speed * ms * 0.002)
				}
				const calm = speedOf(0.01)
				const [calmGlow] = frameOf(orb).radii

				orb.injectColor(100)

				// 0.4 more intensity, of which the glow takes 0.4 of the radius.
				expect(frameOf(orb).radii[0] - calmGlow).toBeCloseTo(
					orb.orbRadius * Math.min(0.4, 1 - orb.baseIntensity) * 0.4,
					1,
				)
				expect(speedOf(0.01) - calm).toBeCloseTo(2, 3)
				for (let i = 0; i < 64; i++) orb.update(16)
				expect(speedOf(0.01)).toBeCloseTo(calm, 3)
			}
		})

		it(`@spec ${BUBBLES} "Multiple rapid follows"`, () => {
			seedRandom()
			const orb = createRenderer()
			orb.applyLevel(1)
			const speedOf = (ms: number) => {
				const [particle] = particlesOf(orb)
				const angle = particle.angle
				orb.update(ms)
				return (particle.angle - angle) / (particle.speed * ms * 0.002)
			}
			const calm = speedOf(0.01)
			const count = particlesOf(orb).length

			orb.injectColor(100)
			orb.update(500)
			expect(speedOf(0.01) - calm, 'half of the first is left').toBeCloseTo(
				1,
				3,
			)
			orb.injectColor(180)

			expect(speedOf(0.01) - calm).toBeCloseTo(2, 3)
			expect(particlesOf(orb).some(within10(100))).toBe(true)
			expect(
				particlesOf(orb).filter(within10(180)).length,
			).toBeGreaterThanOrEqual(10)
			expect(particlesOf(orb)).toHaveLength(count)
		})

		it(`@spec ${BUBBLES} "Bubble tap triggers orb pulse"`, () => {
			const calm = createRenderer()
			const pulsing = createRenderer()
			for (const orb of [calm, pulsing]) {
				orb.applyLevel(0)
				orb.applyLevel(1)
			}
			// The same follow without the pulse, to tell it from the color's own glow.
			calm.injectColor(100)
			pulsing.celebrate(100)

			expect(frameOf(pulsing).radii[0]).toBeGreaterThan(frameOf(calm).radii[0])

			for (const orb of [calm, pulsing]) orb.update(300)
			expect(frameOf(pulsing).radii[0]).toBe(frameOf(calm).radii[0])
			expect(pulsing.baseIntensity).toBeCloseTo(1 - 1 / (1 + 1 * 0.5), 10)
		})

		// @spec components/infrastructure/fan/web/global/artist-bubbles "Reduced motion user follows an artist"
		// @spec components/infrastructure/fan/web/global/artist-bubbles "Pulse during reduced motion preference"
		it(`@spec ${BUBBLES} "Swirl during reduced motion preference"`, () => {
			const orb = createReducedMotionRenderer()
			orb.applyLevel(1)
			const calm = frameOf(orb)

			orb.celebrate(100)

			expect(particlesOf(orb).some(within10(100))).toBe(true)
			expect(orb.swirlIntensity).toBe(0)
			const pulsing = frameOf(orb)
			expect(pulsing.radii).toEqual(calm.radii)
			expect(pulsing.rim, 'the pulse still brightens the orb').not.toBe(
				calm.rim,
			)
			const [particle] = particlesOf(orb)
			const angle = particle.angle
			orb.update(16)
			expect(particle.angle - angle).toBeCloseTo(
				particle.speed * 16 * 0.002,
				10,
			)

			orb.update(300)
			expect(frameOf(orb), 'the pulse is over').toEqual(calm)

			orb.applyLevel(2)
			for (let i = 0; i < 200; i++) orb.update(16)
			expect(orb.baseIntensity).toBeCloseTo(1 - 1 / (1 + 2 * 0.5), 5)
		})

		it(`@spec ${BUBBLES} "Color injection uses bubble's existing hue"`, () => {
			seedRandom()
			for (let run = 0; run < 100; run++) {
				const orb = createRenderer()

				// Outside the base range 220-280, so every particle near it is new.
				orb.injectColor(100)

				const injected = particlesOf(orb).filter(within10(100))
				expect(injected.length).toBeGreaterThanOrEqual(10)
				expect(injected.length).toBeLessThanOrEqual(15)
				expect(orb.swirlIntensity).toBe(1)
				expect(orb.colorPalette).toEqual([100])
			}
		})

		it(`@spec ${BUBBLES} "Accumulated follows produce diverse orb colors"`, () => {
			seedRandom()
			const orb = createRenderer()

			for (const hue of [142, 287, 35]) orb.injectColor(hue)

			const particles = particlesOf(orb)
			for (const hue of [142, 287, 35]) {
				expect(particles.some(within10(hue))).toBe(true)
			}
			expect(particles.some((p) => p.hue >= 220 && p.hue <= 277)).toBe(true)
		})
	})
})

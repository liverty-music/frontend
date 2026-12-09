import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { OrbRenderer } from '../../src/components/artist-bubbles/orb-renderer'

describe('OrbRenderer', () => {
	function createRenderer(): OrbRenderer {
		const renderer = new OrbRenderer()
		renderer.init(400, 600)
		return renderer
	}

	function createReducedMotionRenderer(): OrbRenderer {
		const original = window.matchMedia
		window.matchMedia = vi.fn().mockReturnValue({ matches: true })
		const renderer = new OrbRenderer()
		renderer.init(400, 600)
		window.matchMedia = original
		return renderer
	}

	afterEach(() => {
		vi.restoreAllMocks()
	})

	/**
	 * Discovery's `--orb-baseline`, evaluated from the stylesheets that set it:
	 * `calc(var(--fab-size) / 2 - <n>px)` in discovery-route.css and
	 * `--fab-size` in tokens.css. Returns the baseline and the band the FAB
	 * covers (its centre sits on the field's bottom edge).
	 */
	function discoveryBaseline(): { baseline: number; covered: number } {
		const src = join(__dirname, '../../src')
		const route = readFileSync(
			join(src, 'routes/discovery/discovery-route.css'),
			'utf8',
		)
		const tokens = readFileSync(join(src, 'styles/tokens.css'), 'utf8')
		const rule =
			/--orb-baseline:\s*calc\(var\(--fab-size\) \/ 2 - ([\d.]+)px\);/.exec(
				route,
			)
		const fab = /--fab-size:\s*([\d.]+)rem;/.exec(tokens)
		if (!rule || !fab) throw new Error('--orb-baseline or --fab-size not found')
		const fabPx = Number(fab[1]) * 16
		const covered = Number(rule[1])
		return { baseline: fabPx / 2 - covered, covered }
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
})

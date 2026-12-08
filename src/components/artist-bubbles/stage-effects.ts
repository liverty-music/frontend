export interface StageParams {
	level: number
	orbRadius: number
	breathAmplitude: number
	breathSpeed: number
	orbitalCount: number
	orbitalSpeedMultiplier: number
	lightRayCount: number
	lightRayAlpha: number
	lightRayRotationSpeed: number
	groundGlowAlpha: number
	shockwaveEnabled: boolean
	cometTrailEnabled: boolean
	glowAlpha: number
	particleVisibilityRatio: number
	nebulaLayerCount: number
	nebulaAlpha: number
	vortexTrailLength: number
	beatBPM: number
	strobeEnabled: boolean
	orbitalTailArc: number
	orbitalSize: number
	lightRayWidthMin: number
	lightRayWidthMax: number
}

/** The orb's radius before any follow, at every screen width. */
export const SEED_ORB_RADIUS = 24
/** The orb's largest radius as a share of the bubble field's height. */
const MAX_RADIUS_PER_FIELD_HEIGHT = 0.11
const MAX_ORBITALS = 12
const MAX_LIGHT_RAYS = 14
const FULL_SHOW = 5

/** The orb's largest radius, reached at follow 5, for a field `fieldHeight` px tall. */
export function maxOrbRadius(fieldHeight: number): number {
	return Math.max(SEED_ORB_RADIUS, MAX_RADIUS_PER_FIELD_HEIGHT * fieldHeight)
}

/**
 * The orb's radius after `followCount` follows in a field `fieldHeight` px
 * tall: one curve at every screen width, rising by the same step with each
 * follow from the seed radius to the largest at follow 5, and staying there.
 */
export function orbRadiusAt(followCount: number, fieldHeight: number): number {
	const max = maxOrbRadius(fieldHeight)
	const steps = Math.min(Math.max(followCount, 0), FULL_SHOW)
	return SEED_ORB_RADIUS + ((max - SEED_ORB_RADIUS) * steps) / FULL_SHOW
}

/**
 * The stage's visual parameters for `followCount` follows in a bubble field
 * `fieldHeight` px tall (a pure function).
 */
export function getStageParams(
	followCount: number,
	fieldHeight: number,
): StageParams {
	const level = followCount
	const fc = followCount

	const orbRadius = orbRadiusAt(fc, fieldHeight)

	// Breathing pulse
	const breathAmplitude = fc > 0 ? Math.min(0.05, 0.01 + fc * 0.01) : 0
	const breathSpeed = 1.5 + Math.min(fc, FULL_SHOW) * 0.3

	// Orbital particles: appear at 1, max 12 at 5
	let orbitalCount: number
	if (fc < 1) {
		orbitalCount = 0
	} else {
		orbitalCount = Math.min(MAX_ORBITALS, fc * 3 - 1)
	}
	const orbitalSpeedMultiplier = 1 + Math.min(fc, FULL_SHOW) * 0.2

	// Light rays: appear at 2, max 14 at 5
	let lightRayCount: number
	if (fc < 2) {
		lightRayCount = 0
	} else {
		lightRayCount = Math.min(MAX_LIGHT_RAYS, (fc - 1) * 4 - 2)
	}
	const lightRayAlpha = fc >= 2 ? Math.min(0.4, 0.1 + (fc - 2) * 0.1) : 0
	const lightRayRotationSpeed = 0.3 + Math.min(fc, FULL_SHOW) * 0.1
	const lightRayWidthMin = 0.08
	// From follow 5 on the stage stays as it is (FULL_SHOW): 0.24.
	const lightRayWidthMax =
		fc >= 2 ? 0.12 + (Math.min(fc, FULL_SHOW) - 2) * 0.04 : 0.08

	// Ground glow: appears at 1
	const groundGlowAlpha = fc >= 1 ? Math.min(0.2, fc * 0.04) : 0

	// Shockwave: enabled at 3+
	const shockwaveEnabled = fc >= 3

	// Comet trail: enabled at 3+
	const cometTrailEnabled = fc >= 3

	// Strobe: enabled at 3+
	const strobeEnabled = fc >= 3

	// Outer glow alpha
	const glowAlpha = 0.1 + Math.min(1, fc / FULL_SHOW) * 0.3

	// Particle visibility
	const particleVisibilityRatio = fc > 0 ? Math.min(1, 0.3 + fc * 0.15) : 0.1

	// Nebula: appears at 2, max 3 layers at 4
	let nebulaLayerCount: number
	if (fc < 2) {
		nebulaLayerCount = 0
	} else {
		nebulaLayerCount = Math.min(3, fc - 1)
	}
	const nebulaAlpha = fc >= 2 ? Math.min(0.25, 0.08 + (fc - 2) * 0.06) : 0

	// Vortex trails: appear at 1, max length 6 at 3
	const vortexTrailLength = fc >= 1 ? Math.min(6, fc * 2) : 0

	// Beat sync: appears at 2, max BPM 2.0 at 5
	const beatBPM = fc >= 2 ? Math.min(2.0, 0.8 + (fc - 2) * 0.4) : 0

	// Orbital tail arc: appears at 2, max 45 degrees at 4
	const orbitalTailArc = fc >= 2 ? Math.min(45, (fc - 1) * 15) : 0

	// Orbital size: 2 at 0, 4 at 1, up to 8 at 4+
	const orbitalSize = fc >= 1 ? Math.min(8, 2 + fc * 2) : 2

	return {
		level,
		orbRadius,
		breathAmplitude,
		breathSpeed,
		orbitalCount,
		orbitalSpeedMultiplier,
		lightRayCount,
		lightRayAlpha,
		lightRayRotationSpeed,
		groundGlowAlpha,
		shockwaveEnabled,
		cometTrailEnabled,
		glowAlpha,
		particleVisibilityRatio,
		nebulaLayerCount,
		nebulaAlpha,
		vortexTrailLength,
		beatBPM,
		strobeEnabled,
		orbitalTailArc,
		orbitalSize,
		lightRayWidthMin,
		lightRayWidthMax,
	}
}

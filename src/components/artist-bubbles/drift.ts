// The drift of a bubble around its resting place (route/discovery "Bubbles at
// rest drift"). It is added where a bubble is drawn: a physics body never moves
// because of it, so the engine can sleep a settled field.

/** The farthest a bubble is drawn from its place, on each axis, in CSS px. */
const REACH = 6
/** The most a body stretches and squeezes, as a share of its size. */
const STRETCH = 0.018
/** How fast the stretch turns, in radians per second. */
const STRETCH_RATE = 0.9

/**
 * The offset, at `t` seconds, of a bubble whose resting place is (`x`, `y`).
 * The phase comes from the place, so bubbles close to each other move nearly
 * together, like things in one current.
 */
export function driftOffset(
	x: number,
	y: number,
	t: number,
): { dx: number; dy: number } {
	return {
		dx:
			REACH *
			(0.72 * Math.sin(0.55 * t + 0.006 * x + 0.004 * y) +
				0.28 * Math.sin(0.31 * t + 0.013 * y)),
		dy:
			REACH *
			(0.7 * Math.sin(0.43 * t + 0.008 * x - 0.005 * y) +
				0.3 * Math.sin(0.7 * t + 0.011 * x)),
	}
}

/**
 * `at + offset` on one axis of a field `size` wide, for a bubble of `radius`.
 * The drift never takes a bubble further past an edge than it rests, so the
 * canvas's edge does not cut its film.
 */
export function keptInField(
	at: number,
	offset: number,
	radius: number,
	size: number,
): number {
	return Math.min(
		Math.max(at + offset, Math.min(at, radius)),
		Math.max(at, size - radius),
	)
}

/**
 * The share a body is wider, and lower, than its size at `t` seconds: a bubble
 * squeezes one way as it stretches the other. Each bubble has its own `phase`.
 */
export function stretch(t: number, phase: number): number {
	return STRETCH * Math.sin(STRETCH_RATE * t + phase)
}

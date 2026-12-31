/**
 * The geometry of `verification-mark`: shapes as a radius per angle, so any two
 * morph into each other point by point, and the M3 spring that moves them.
 * The shapes approximate those of the M3 shape library
 * (https://m3.material.io/styles/shape); the web has no library of them.
 */

/** Points around a shape. */
const POINTS = 180
const TURN = Math.PI * 2

/** A shape: the radius at each of the points, 1 at its widest. */
export type Shape = readonly number[]

const shapeOf = (radius: (angle: number) => number): Shape =>
	Array.from({ length: POINTS }, (_, i) => radius((i / POINTS) * TURN))

/** A circle with `lobes` bumps of this depth. */
const lobed = (lobes: number, depth: number): Shape =>
	shapeOf((a) => 1 - depth + depth * Math.cos(lobes * a))

/** A polygon; `round` blends it towards a circle. */
const polygon = (sides: number, round: number): Shape =>
	shapeOf((a) => {
		const step = TURN / sides
		const along = ((a + Math.PI / 2) % step) - step / 2
		return (Math.cos(step / 2) / Math.cos(along)) * (1 - round) + round * 0.9
	})

const ellipse = (minor: number, tilt: number): Shape =>
	shapeOf(
		(a) => minor / Math.hypot(minor * Math.cos(a - tilt), Math.sin(a - tilt)),
	)

/**
 * What the mark passes through while the code is checked, in the order M3's
 * loading indicator does: burst, scallop, pentagon, ellipse, four lobes
 * (https://m3.material.io/components/loading-indicator/overview).
 */
export const CHECKING_SHAPES: readonly Shape[] = [
	lobed(10, 0.11),
	lobed(9, 0.07),
	polygon(5, 0.35),
	ellipse(0.68, -0.8),
	lobed(4, 0.15),
	ellipse(0.78, 0.7),
]

/** What it ends on: the 12-sided cookie. */
export const VERIFIED_SHAPE: Shape = lobed(12, 0.065)

/** The `d` of a path around the origin, at this radius. */
export function pathOf(shape: Shape, radius: number): string {
	const points = shape.map((r, i) => {
		const a = (i / shape.length) * TURN
		const x = (Math.cos(a) * r * radius).toFixed(2)
		const y = (Math.sin(a) * r * radius).toFixed(2)
		return `${x} ${y}`
	})
	return `M${points.join('L')}Z`
}

/** The shape this far from one to the other; a spring goes past 1. */
export const mix = (from: Shape, to: Shape, at: number): Shape =>
	from.map((r, i) => r + ((to[i] ?? r) - r) * at)

/** Damping ratio and stiffness of an M3 Expressive spring (`md.sys.motion.spring.*`). */
export interface SpringToken {
	damping: number
	stiffness: number
}

export const DEFAULT_SPATIAL: SpringToken = { damping: 0.8, stiffness: 380 }
export const SLOW_SPATIAL: SpringToken = { damping: 0.8, stiffness: 200 }

/** A damped spring of mass 1 that moves a value to its target. */
export class Spring {
	private velocity = 0

	constructor(
		private readonly token: SpringToken,
		public value: number,
		public readonly target: number,
	) {}

	/** Move on by this many seconds. */
	public step(seconds: number): number {
		const { damping, stiffness } = this.token
		const friction = 2 * damping * Math.sqrt(stiffness)
		// Small steps keep the integration stable.
		for (let left = seconds; left > 0; left -= 0.002) {
			const dt = Math.min(left, 0.002)
			this.velocity +=
				(-stiffness * (this.value - this.target) - friction * this.velocity) *
				dt
			this.value += this.velocity * dt
		}
		return this.value
	}

	/** Whether it has come to rest, to less than what a screen shows. */
	public get settled(): boolean {
		const scale = Math.max(1, Math.abs(this.target))
		return (
			Math.abs(this.value - this.target) < 0.001 * scale &&
			Math.abs(this.velocity) < 0.01 * scale
		)
	}
}

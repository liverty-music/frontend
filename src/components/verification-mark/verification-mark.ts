import { bindable, resolve } from 'aurelia'

import { IAnimationPreference } from '../../services/animation-preference'
import {
	CHECKING_SHAPES,
	DEFAULT_SPATIAL,
	mix,
	pathOf,
	type Shape,
	SLOW_SPATIAL,
	Spring,
	VERIFIED_SHAPE,
} from './verification-mark-shapes'

/** The radius of the mark in the drawing's units; CSS scales it down while checking. */
const RADIUS = 78
/** Seconds each shape is held before the next one while checking. */
const SHAPE_SECONDS = 0.65
/** Degrees per second the mark turns while checking, on top of each morph's quarter turn. */
const TURN_PER_SECOND = 60

/** The small shapes thrown out around the verified mark. */
const BITS = Array.from({ length: 12 }, (_, i) => {
	const angle = (i / 12) * Math.PI * 2 + 0.25
	// Sideways there is room to fly; up and down stay clear of the heading and
	// the text below.
	const reach = 104 + (i % 3) * 22
	const size = 7 + (i % 3) * 3
	return {
		d: pathOf(CHECKING_SHAPES[i % CHECKING_SHAPES.length] as Shape, size),
		x: `${Math.round(Math.cos(angle) * reach)}px`,
		y: `${Math.round(Math.sin(angle) * reach * 0.66)}px`,
		turn: `${(i % 2 ? 1 : -1) * (90 + i * 12)}deg`,
		tone: ['primary', 'secondary', 'accent'][i % 3],
	}
})

/**
 * The mark of the email verification sheet: a shape that keeps morphing while
 * the code is checked, and morphs into a cookie with a check once `verified`.
 * The morph is the only motion computed here, because a stylesheet cannot morph
 * a path in Safari; size, colour, the check and the small shapes are CSS.
 * With reduced motion it draws the two states still.
 *
 * It is decoration: the text next to it says what happens.
 */
export class VerificationMark {
	@bindable public verified = false
	/** Hold the drawing: nothing moves in a mark nobody sees. */
	@bindable public paused = false

	/** True once the verified shape stands still. */
	public settled = false

	/** Bound via `ref`. */
	public shapeElement?: SVGPathElement

	public readonly bits = BITS

	private readonly motion = resolve(IAnimationPreference)

	private frame = 0
	private shape: Shape = CHECKING_SHAPES[0] as Shape
	private from: Shape = this.shape
	private rotation = 0
	private index = -1
	private checking = 0
	private last: number | null = null
	private morph = new Spring(DEFAULT_SPATIAL, 1, 1)
	private turn: Spring | null = null
	private isAttached = false

	public attached(): void {
		this.isAttached = true
		if (this.verified) this.settleOn()
		this.start()
	}

	public detaching(): void {
		this.isAttached = false
		this.stop()
	}

	public verifiedChanged(): void {
		if (!this.isAttached || !this.verified) return
		this.settleOn()
		this.start()
	}

	public pausedChanged(): void {
		if (!this.isAttached) return
		if (this.paused) this.stop()
		else if (!this.settled) this.start()
	}

	/** Head for the verified shape from wherever the morph stands. */
	private settleOn(): void {
		this.from = this.shape
		this.morph = new Spring(DEFAULT_SPATIAL, 0, 1)
		// The cookie has 12 lobes: any multiple of 30 degrees shows it upright.
		const upright = Math.ceil(this.rotation / 30) * 30 + 90
		this.turn = new Spring(SLOW_SPATIAL, this.rotation, upright)
	}

	private start(): void {
		this.stop()
		if (this.paused) return
		if (this.motion.reducedMotion) {
			this.shape = this.verified
				? VERIFIED_SHAPE
				: (CHECKING_SHAPES[0] as Shape)
			this.rotation = 0
			this.draw()
			this.settled = this.verified
			return
		}
		this.draw()
		this.frame = requestAnimationFrame(this.step)
	}

	private stop(): void {
		cancelAnimationFrame(this.frame)
		this.last = null
	}

	private readonly step = (now: number): void => {
		// A tab left in the background comes back with a long gap.
		const seconds =
			this.last === null ? 0 : Math.min(0.05, (now - this.last) / 1000)
		this.last = now

		if (this.turn === null) {
			this.checking += seconds
			const index = Math.floor(this.checking / SHAPE_SECONDS)
			if (index !== this.index) {
				this.index = index
				this.from = this.shape
				this.morph = new Spring(DEFAULT_SPATIAL, 0, 1)
			}
			const next = CHECKING_SHAPES[
				(this.index + 1) % CHECKING_SHAPES.length
			] as Shape
			this.shape = mix(this.from, next, this.morph.step(seconds))
			this.rotation =
				this.index * 90 +
				this.morph.value * 90 +
				this.checking * TURN_PER_SECOND
		} else {
			this.shape = mix(this.from, VERIFIED_SHAPE, this.morph.step(seconds))
			this.rotation = this.turn.step(seconds)
			if (this.morph.settled && this.turn.settled) {
				this.shape = VERIFIED_SHAPE
				this.rotation = this.turn.target
				this.draw()
				this.settled = true
				return
			}
		}
		this.draw()
		this.frame = requestAnimationFrame(this.step)
	}

	private draw(): void {
		const path = this.shapeElement
		if (!path) return
		path.setAttribute('d', pathOf(this.shape, RADIUS))
		path.setAttribute('transform', `rotate(${this.rotation.toFixed(2)})`)
	}
}

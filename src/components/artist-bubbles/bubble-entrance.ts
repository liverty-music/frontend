import { easeOutBack, easeOutQuad } from './easing'

/**
 * The bleed-in of the first bubble field of a visit (discovery spec "The
 * first bubble field bleeds in"): a soft glow in the bubble's colour spreads
 * from its centre, then the body fades in without overshoot while it rises into
 * place and grows with a slight overshoot. Everything here is a function of
 * real elapsed time, so the entrance takes the same time at any frame rate.
 * Pure, so the timing is unit-tested without a canvas.
 */

/** Every bubble starts within this long of the first. */
export const ENTRANCE_SPREAD_MS = 650
/** The glow starts this long before the body. */
export const ENTRANCE_GLOW_LEAD_MS = 160
/** The body fades in over this long, without overshoot. */
export const ENTRANCE_FADE_MS = 700
/** The body rises and grows over this long. */
export const ENTRANCE_SETTLE_MS = 900
/** The body rises this far into place. */
export const ENTRANCE_RISE_PX = 10
/** The body grows from this share of its size. */
export const ENTRANCE_FROM_SCALE = 0.82
/** Under reduced motion the body only fades, over at most this long. */
export const ENTRANCE_REDUCED_FADE_MS = 100
/** The glow reaches its full strength by this time, then fades out. */
const GLOW_PEAK_MS = 220
/** The glow is gone by this time. */
const GLOW_END_MS = ENTRANCE_GLOW_LEAD_MS + ENTRANCE_SETTLE_MS
/** From the first bubble starting to the last one being in place and still. */
export const ENTRANCE_TOTAL_MS = ENTRANCE_SPREAD_MS + GLOW_END_MS

/**
 * A bubble's entrance clock, in ms since it started. Negative while it waits
 * for its turn.
 */
export interface BubbleEntrance {
	clock: number
}

/** How an entering bubble looks at one moment. */
export interface EntranceFrame {
	/** The body's opacity, 0 to 1. */
	opacity: number
	/** The body's size as a share of its full size. */
	scale: number
	/** How far below its place the body is drawn, in CSS px. */
	rise: number
	/** The glow's opacity, 0 to 1. */
	glow: number
	/** The glow's size as a share of its full size. */
	glowScale: number
	/** The entrance is over: the bubble is in place and fully shown. */
	done: boolean
}

const clamp01 = (n: number): number => Math.min(1, Math.max(0, n))

/**
 * The start delays of `count` bubbles, in a scattered order: the first is 0
 * and every one is under `ENTRANCE_SPREAD_MS`. The golden ratio step walks the
 * range without repeating or sweeping across the field in a line. Under
 * reduced motion nothing waits.
 */
export function entranceDelays(count: number, reduced: boolean): number[] {
	const golden = 0.6180339887498949
	return Array.from({ length: count }, (_, i) =>
		reduced ? 0 : Math.floor(((i * golden) % 1) * ENTRANCE_SPREAD_MS),
	)
}

/** The entrance of a bubble that starts `delay` ms from now. */
export function startEntrance(delay: number): BubbleEntrance {
	return { clock: -delay }
}

/** How a bubble looks `clock` ms into its entrance. */
export function entranceFrame(clock: number, reduced: boolean): EntranceFrame {
	if (reduced) {
		const t = clamp01(clock / ENTRANCE_REDUCED_FADE_MS)
		return {
			opacity: t,
			scale: 1,
			rise: 0,
			glow: 0,
			glowScale: 1,
			done: clock >= ENTRANCE_REDUCED_FADE_MS,
		}
	}
	if (clock < 0) {
		return {
			opacity: 0,
			scale: ENTRANCE_FROM_SCALE,
			rise: ENTRANCE_RISE_PX,
			glow: 0,
			glowScale: 0.3,
			done: false,
		}
	}
	const body = clock - ENTRANCE_GLOW_LEAD_MS
	const fade = clamp01(body / ENTRANCE_FADE_MS)
	const settle = clamp01(body / ENTRANCE_SETTLE_MS)
	const glowIn = clamp01(clock / GLOW_PEAK_MS)
	const glowOut = clamp01((clock - GLOW_PEAK_MS) / (GLOW_END_MS - GLOW_PEAK_MS))
	return {
		// Ease-out: it arrives quickly and settles, never past 1.
		opacity: easeOutQuad(fade),
		scale:
			ENTRANCE_FROM_SCALE + (1 - ENTRANCE_FROM_SCALE) * easeOutBack(settle),
		rise: ENTRANCE_RISE_PX * (1 - easeOutQuad(settle)),
		glow: easeOutQuad(glowIn) * (1 - glowOut),
		glowScale: 0.3 + 0.7 * easeOutQuad(clamp01(clock / 420)),
		done: clock >= GLOW_END_MS,
	}
}

import type { WaitingFilm } from './opening-film'
import { clamp01 } from './opening-motion'

/**
 * The pictures that wait for the visitor's tap, as functions of time. The owner
 * chose both by eye (`prototype/index.html` of the OpenSpec change
 * `compare-beam-and-signal-openings`), so their numbers have no other source.
 */

/** How long a tapped picture takes to go, in seconds. */
export const WAITING_GONE = 0.5

/** Everything a waiting picture is drawn from. */
export interface WaitingPicture {
	/** Since the picture appeared, in seconds. */
	readonly time: number
	/** The visitor's tap: the seconds since it, and where, in CSS pixels. */
	readonly tap: {
		readonly since: number
		readonly x: number
		readonly y: number
	} | null
	/** The finger over the picture, and how much of it is there, 0 to 1. */
	readonly finger: readonly [x: number, y: number, there: number]
	/** How far the finger presses, 0 to 1. */
	readonly press: number
	/** Beam: how far the needle has sunk. Signal: how hard the ring is hit. */
	readonly beat: number
	/** How far the record has turned, in radians. */
	readonly spin: number
	/** The strength of the electric bleed, 0 to 1. */
	readonly bleed: number
}

const BEAM_CYCLE = 3.4
const SIGNAL_CYCLE = 2.7

const ramp = (t: number, from: number, to: number): number => {
	const x = clamp01((t - from) / (to - from))
	return x * x * (3 - 2 * x)
}

/** A blow that comes in `rise` seconds and fades. */
const blow = (t: number, rise: number, fade: number): number =>
	t < 0 ? 0 : Math.min(t / rise, 1) * Math.exp(-t * fade)

/** What moves by itself at `time`; `since` is the time since the tap. */
export function waitingMotion(
	film: WaitingFilm,
	time: number,
	since: number | null,
): Pick<WaitingPicture, 'beat' | 'spin' | 'bleed'> {
	if (film === 'beam') {
		const t = time % BEAM_CYCLE
		const near = ramp(t, 0.5, 1.6) * (1 - ramp(t, 2.15, 2.75))
		return {
			beat: near * (0.9 + 0.02 * Math.sin(t * 9) * near),
			// The record is flung round as the film takes over.
			spin: time * 1.2 + (since === null ? 0 : since * since * 14),
			bleed: 0,
		}
	}
	const t = time % SIGNAL_CYCLE
	const hit = 0.5 * blow(t - 0.5, 0.02, 9) + 1.15 * blow(t - 0.85, 0.03, 5.5)
	const torn = since === null ? 0 : Math.max(0, 1 - since * 2.6)
	return { beat: hit, spin: 0, bleed: Math.max(Math.min(hit, 1), torn) }
}

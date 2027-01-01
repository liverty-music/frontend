import type { OpeningFilm } from './opening-film'
import type { Stage } from './opening-stage'

/**
 * Where the page around the picture puts things: the words over the waiting
 * picture, and the points the change into Screen 1 starts from. In CSS pixels
 * from the picture's top left corner.
 */
export interface OpeningPlaces {
	/** The middle of the finished name, of Beam's record and of Signal's ring. */
	readonly middle: number
	/** The middle of the words that say what a tap does. */
	readonly words: number
	/** The middle of the I of MUSIC, which the visitor passes through in Beam. */
	readonly letterX: number
	readonly letterY: number
}

/** The room the scroll control takes at the lower edge. */
const CONTROL = 60
/**
 * The words stand this far below the record, or halfway to the control, but
 * never so close that they touch the record's bright rim.
 */
const BELOW_RECORD = 44
const CLEAR_OF_RIM = 14

/** The radius of Beam's record while it waits, as in waiting-beam.glsl. */
const record = ({ width, height }: Stage): number =>
	Math.min(width * 0.45, height * 0.36)

export function openingPlaces(film: OpeningFilm, stage: Stage): OpeningPlaces {
	const middle = (stage.top + stage.bottom) / 2
	const under = middle + record(stage)
	const halfway = (stage.height - CONTROL - under) / 2
	const letter = stage.music[3]
	return {
		middle,
		words:
			film === 'beam'
				? under + Math.max(CLEAR_OF_RIM, Math.min(BELOW_RECORD, halfway))
				: middle,
		letterX: letter.x,
		letterY: letter.y,
	}
}

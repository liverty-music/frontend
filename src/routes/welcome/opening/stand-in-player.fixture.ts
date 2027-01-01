import { Registration } from 'aurelia'

import type { OpeningEvents, OpeningPlayback } from './opening-player'
import { IOpeningPlayerLoader } from './opening-player-loader'

/** Places like the real ones of a small screen. */
const PLACES = { middle: 300, words: 480, letterX: 240, letterY: 380 }

/** A player that draws nothing and tells `events` what the real one would. */
const standIn = (
	events: OpeningEvents,
	completes: boolean,
): OpeningPlayback => {
	const drawn = () => {
		events.laidOut(PLACES)
		events.drawn()
	}
	return {
		wait: drawn,
		giveWay: () => {},
		play: () => {
			drawn()
			events.runs(0)
			if (completes) events.complete()
		},
		setInView: () => {},
		point: () => {},
		press: () => {},
		unpoint: () => {},
		tap: () => {},
		dispose: () => {},
	}
}

const loader = (completes: boolean, after = 0) =>
	Registration.instance(IOpeningPlayerLoader, {
		start: async (_canvas, events) => {
			await new Promise((resolve) => setTimeout(resolve, after))
			return standIn(events, completes)
		},
	} satisfies IOpeningPlayerLoader)

/**
 * A film that is a dark picture and complete at once, for the stories about
 * what stands around the film. Without a graphics processor (in CI) the real
 * one takes up to a second for each picture as large as a story's screen.
 */
export const standInFilm = loader(true)

/** The same, but its name is never complete. */
export const standInEndlessFilm = loader(false)

/** The same, whose first picture takes `after` milliseconds. */
export const standInLateFilm = (after: number) => loader(true, after)

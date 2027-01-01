import { Registration } from 'aurelia'

import type { OpeningPlayback } from './opening-player'
import { IOpeningPlayerLoader } from './opening-player-loader'

/**
 * A film that is a dark picture and complete at once, for the stories about
 * what stands around the film. Without a graphics processor (in CI) the real
 * one takes up to a second for each picture as large as a story's screen.
 */
export const standInFilm = Registration.instance(IOpeningPlayerLoader, {
	start: async (_canvas, events): Promise<OpeningPlayback> => ({
		play: () => {
			events.drawn()
			events.complete()
			events.runs(0)
		},
		pause: () => {},
		resume: () => {},
		setInView: () => {},
		setScrolled: () => {},
		point: () => {},
		tap: () => {},
		dispose: () => {},
	}),
} satisfies IOpeningPlayerLoader)

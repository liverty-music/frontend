import { DI } from 'aurelia'

import type { OpeningFilm } from './opening-film'
import type { OpeningClips } from './sounds/studio'

/**
 * Makes the sound of an opening film. The code of a sound loads only then, so
 * that the first picture never waits for it.
 */
export interface IOpeningSoundLoader {
	/** Whether the film has a sound. */
	has(film: OpeningFilm): boolean
	/** Rejects when the sound cannot be loaded or made. */
	load(film: OpeningFilm): Promise<OpeningClips>
}

const SOUNDS: Partial<Record<OpeningFilm, () => Promise<OpeningClips>>> = {
	beam: async () => (await import('./sounds/rhodes')).makeRhodes(),
	signal: async () => (await import('./sounds/bass-cut')).makeBassCut(),
}

export const IOpeningSoundLoader = DI.createInterface<IOpeningSoundLoader>(
	'IOpeningSoundLoader',
	(x) =>
		x.instance({
			has: (film) => film in SOUNDS,
			load: async (film) => {
				const make = SOUNDS[film]
				if (!make) throw new Error(`The opening film ${film} has no sound`)
				return make()
			},
		}),
)

import { DI } from 'aurelia'

import {
	type AssignedFilm,
	loadAssignedFilm,
	saveAssignedFilm,
} from '../../../adapter/storage/opening-film-storage'
import { isOpeningFilm, type OpeningFilm } from './opening-film'

export type ChosenFilm =
	/** The film the device is assigned to: it counts for the comparison. */
	| { readonly assigned: true; readonly film: AssignedFilm }
	/** The film the address names, for this visit alone. */
	| { readonly assigned: false; readonly film: OpeningFilm }

export interface IOpeningFilmChoice {
	/**
	 * The opening film of a visit. `named` is the value of `film` in the
	 * address, or null.
	 */
	choose(named: string | null): ChosenFilm
}

export const IOpeningFilmChoice = DI.createInterface<IOpeningFilmChoice>(
	'IOpeningFilmChoice',
	(x) => x.singleton(OpeningFilmChoice),
)

/**
 * Chooses the opening film of a visit to Welcome: the one the address names,
 * or else the one of Beam and Signal this device is assigned to. The app
 * assigns it, not PostHog: the film starts before PostHog is loaded, and an
 * answer that came later would change a film that already plays.
 */
export class OpeningFilmChoice implements IOpeningFilmChoice {
	/**
	 * Held here too, so that a device that keeps nothing (a private window)
	 * shows one film until the app is loaded again.
	 */
	private assignedFilm: AssignedFilm | null = null

	public choose(named: string | null): ChosenFilm {
		if (isOpeningFilm(named)) return { assigned: false, film: named }
		this.assignedFilm ??= loadAssignedFilm() ?? this.assign()
		return { assigned: true, film: this.assignedFilm }
	}

	private assign(): AssignedFilm {
		const film = Math.random() < 0.5 ? 'beam' : 'signal'
		saveAssignedFilm(film)
		return film
	}
}

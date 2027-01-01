/**
 * The six opening films of Welcome. The name is also what `/welcome?film=`
 * takes and the value of the `film` property of the analytics events.
 */
export const OPENING_FILMS = [
	'horizon',
	'scratch',
	'beam',
	'signal',
	'cross',
	'warp',
] as const

export type OpeningFilm = (typeof OPENING_FILMS)[number]

/** The films that wait for the visitor's tap; the others play by themselves. */
export type WaitingFilm = Extract<OpeningFilm, 'beam' | 'signal'>

/**
 * How long after the tap the film starts, in seconds: in Signal the ripple of
 * the tap would lie behind LIVE.
 */
export const FILM_AFTER_TAP: Readonly<Record<WaitingFilm, number>> = {
	beam: 0,
	signal: 0.3,
}

export const waitsForTap = (film: OpeningFilm): film is WaitingFilm =>
	film in FILM_AFTER_TAP

export function isOpeningFilm(name: string | null): name is OpeningFilm {
	return (OPENING_FILMS as readonly (string | null)[]).includes(name)
}

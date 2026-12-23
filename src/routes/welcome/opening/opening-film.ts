/**
 * The six opening films of Welcome, in the order of their tabs. The name is
 * also the value of the `film` property of the analytics events.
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

/** What the tabs say: the films' names, the same in every language. */
export const OPENING_FILM_NAMES: Readonly<Record<OpeningFilm, string>> = {
	horizon: 'Horizon',
	scratch: 'Scratch',
	beam: 'Beam',
	signal: 'Signal',
	cross: 'Cross',
	warp: 'Warp',
}

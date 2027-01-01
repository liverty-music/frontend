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

export function isOpeningFilm(name: string | null): name is OpeningFilm {
	return (OPENING_FILMS as readonly (string | null)[]).includes(name)
}

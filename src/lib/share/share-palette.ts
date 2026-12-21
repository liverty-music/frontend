/**
 * The colours of the share images that are not an artist's and not a stage's
 * (design.md decision 7). They are not UI tokens: the night sky, the title's
 * yellow and the panel tint belong to the images alone, so they live here as
 * `oklch()` strings, once, and the painters import them.
 *
 * The stage colours (HOME, NEAR, AWAY) are UI tokens and are read from the
 * stylesheet by `readStageColors`.
 */

/** The sky of the tier list image, top to bottom. */
export const SKY_TIER = [
	'oklch(17.2% 0.073 297)',
	'oklch(29.5% 0.142 293)',
	'oklch(42.9% 0.186 324)',
	'oklch(61% 0.206 6)',
] as const

/** The sky of the live lineup poster. */
export const SKY_POSTER = [
	'oklch(17.2% 0.073 297)',
	'oklch(33.1% 0.154 306)',
	'oklch(54.3% 0.21 354)',
	'oklch(72.6% 0.178 43)',
] as const

/** The sky of the live lineup timetable. */
export const SKY_TIMETABLE = [
	'oklch(15.7% 0.058 284)',
	'oklch(24.1% 0.113 283)',
	'oklch(36.9% 0.169 310)',
	'oklch(48% 0.19 349)',
] as const

/** The glow behind a title. */
export const TITLE_GLOW = 'oklch(67.7% 0.238 357)'
/** The yellow of a title's second line and of the chasing label. */
export const TITLE_ACCENT = 'oklch(90.9% 0.163 97)'
/** Dark text on a bright fill, and the tier row's panel. */
export const INK = 'oklch(16.8% 0.072 294)'
export const PANEL = 'oklch(16.8% 0.072 294 / 78.4%)'
/** The poster's translucent band behind its names. */
export const POSTER_BAND = 'oklch(17.6% 0.068 311 / 80%)'
/** Dark text on the title accent. */
export const INK_ON_ACCENT = 'oklch(26% 0.102 324)'
/** A hairline between months. */
export const HAIRLINE = 'oklch(100% 0 0 / 18.8%)'
/** The three rows of the crowd, from the front-most last. */
export const CROWD = [
	'oklch(26% 0.102 324)',
	'oklch(19.8% 0.075 315)',
	'oklch(13.1% 0.044 311)',
] as const

export interface StageColors {
	readonly home: string
	readonly nearby: string
	readonly away: string
}

const STAGE_TOKENS = {
	home: '--color-stage-home',
	nearby: '--color-stage-near',
	away: '--color-stage-away',
} as const

/**
 * Reads the stage colours from the stylesheet when painting starts. A missing
 * token fails loudly: a stylesheet that does not define it would otherwise
 * paint the images in a fallback colour nobody chose.
 */
export function readStageColors(
	root: Element = document.documentElement,
): StageColors {
	const style = getComputedStyle(root)
	const read = (token: string): string => {
		const value = style.getPropertyValue(token).trim()
		if (value === '') {
			throw new Error(`The stage colour ${token} is not defined`)
		}
		return value
	}
	return {
		home: read(STAGE_TOKENS.home),
		nearby: read(STAGE_TOKENS.nearby),
		away: read(STAGE_TOKENS.away),
	}
}

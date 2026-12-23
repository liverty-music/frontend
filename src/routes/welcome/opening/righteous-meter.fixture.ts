import type { TextMeter } from './opening-stage'

/** Righteous's advance widths in em, measured in Chromium on 2026-12-23. */
const ADVANCES: Readonly<Record<string, number>> = {
	L: 0.565,
	I: 0.27,
	V: 0.6,
	E: 0.58,
	R: 0.65,
	T: 0.58,
	Y: 0.62,
	B: 0.665,
	M: 0.82,
	U: 0.67,
	S: 0.61,
	C: 0.64,
}

const INKS: Readonly<Record<string, { left: number; width: number }>> = {
	LIVERTY: { left: -0.065, width: 3.76 },
	MUSIC: { left: -0.06, width: 2.935 },
	LIVE: { left: -0.065, width: 1.915 },
	LIBERTY: { left: -0.065, width: 3.825 },
}

/** The face's measures without a canvas, for the specs that run outside a browser. */
export const righteousMeter: TextMeter = {
	advance: (text) =>
		[...text].reduce((width, glyph) => width + ADVANCES[glyph], 0),
	ink: (text) => INKS[text],
	capHeight: 0.705,
}

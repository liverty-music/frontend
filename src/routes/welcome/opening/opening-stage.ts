/** Where the letters of the opening stand, before a film moves them. */

export interface Letter {
	readonly glyph: string
	/** The centre of the letter, in CSS pixels. */
	readonly x: number
	readonly y: number
	/** The font size, in CSS pixels. */
	readonly size: number
}

/** The measures of the typeface, in em. */
export interface TextMeter {
	/** The advance width of the text. */
	advance(text: string): number
	/** How far the ink starts left of the text's origin, and its width. */
	ink(text: string): { readonly left: number; readonly width: number }
	readonly capHeight: number
}

/** How much of the screen the name takes in a film. */
export interface Fill {
	/** Of the width and of the height. */
	readonly landscape: readonly [width: number, height: number]
	readonly portrait: readonly [width: number, height: number]
	/** The height of LIVE and of LIBERTY, of the screen's. */
	readonly firstWords: number
	/** How far the letters may be stretched upwards, landscape and portrait. */
	readonly stretch: readonly [landscape: number, portrait: number]
	/** The share of the height the name is centred in. */
	readonly centredIn?: number
}

export interface Stage {
	readonly width: number
	readonly height: number
	readonly portrait: boolean
	/** The finished name. */
	readonly liverty: readonly Letter[]
	readonly music: readonly Letter[]
	readonly livertySize: number
	/** The height of a capital in each line, in CSS pixels. */
	readonly livertyHeight: number
	readonly musicHeight: number
	readonly left: number
	readonly top: number
	readonly right: number
	readonly bottom: number
	readonly centreY: number
	/** The words the name is built from, one above the other. */
	readonly live: readonly Letter[]
	readonly liberty: readonly Letter[]
	/** The × between them. */
	readonly times: Letter
	/** How far the letters are stretched upwards, and a capital's height in em. */
	readonly stretch: number
	readonly capHeight: number
	/** The top of the crowd in Cross. */
	readonly crowdTop: number
}

export function layOutStage(
	width: number,
	height: number,
	fill: Fill,
	meter: TextMeter,
): Stage {
	const portrait = width < height
	const cap = meter.capHeight
	const livertyWidth = meter.ink('LIVERTY').width
	const musicWidth = meter.ink('MUSIC').width
	const [wide, tall] = portrait ? fill.portrait : fill.landscape

	// Both lines are as wide as the name; the letters are stretched upwards to
	// fill the height, and the name gets narrower when that is not enough.
	const linesPerWidth = cap * (1 / livertyWidth + 1 / musicWidth) + 0.035
	const highest = height * tall
	let nameWidth = width * wide
	const stretch = Math.min(
		fill.stretch[portrait ? 1 : 0],
		Math.max(0.86, highest / (nameWidth * linesPerWidth)),
	)
	if (nameWidth * linesPerWidth * stretch > highest) {
		nameWidth = highest / (linesPerWidth * stretch)
	}
	const livertySize = nameWidth / livertyWidth
	const musicSize = nameWidth / musicWidth
	const livertyHeight = cap * livertySize * stretch
	const musicHeight = cap * musicSize * stretch
	const nameHeight = livertyHeight + musicHeight + 0.035 * nameWidth * stretch
	const left = (width - nameWidth) / 2
	const centredIn = fill.centredIn ?? (portrait ? 0.86 : 0.88)
	const top = (height * centredIn - nameHeight) / 2 + height * 0.01
	const bottom = top + nameHeight
	const centreY = top + nameHeight / 2

	/** The letters of a word whose ink is centred on `x`. */
	const row = (text: string, size: number, x: number, y: number): Letter[] => {
		const ink = meter.ink(text)
		const start = x - (ink.width * size) / 2 + ink.left * size
		return [...text].map((glyph, i) => ({
			glyph,
			x:
				start +
				(meter.advance(text.slice(0, i)) + meter.advance(glyph) / 2) * size,
			y,
			size,
		}))
	}

	const line = cap * stretch
	const libertySize = Math.min(
		(width * 0.9) / meter.ink('LIBERTY').width,
		(height * (fill.firstWords - 0.01)) / line,
	)
	const liveSize = Math.min(
		(width * (portrait ? 0.8 : 0.62)) / meter.ink('LIVE').width,
		(height * fill.firstWords) / line,
	)
	const timesSize = Math.min(
		Math.min(libertySize, liveSize) * 0.8,
		height * 0.17,
	)
	const middle = height * (fill.firstWords > 0.3 ? 0.47 : 0.44)
	const all = line * (liveSize + libertySize) + timesSize * 0.95
	const first = middle - all / 2

	return {
		width,
		height,
		portrait,
		liverty: row('LIVERTY', livertySize, width / 2, top + livertyHeight / 2),
		music: row('MUSIC', musicSize, width / 2, bottom - musicHeight / 2),
		livertySize,
		livertyHeight,
		musicHeight,
		left,
		top,
		right: left + nameWidth,
		bottom,
		centreY,
		live: row('LIVE', liveSize, width / 2, first + (line * liveSize) / 2),
		liberty: row(
			'LIBERTY',
			libertySize,
			width / 2,
			middle + all / 2 - (line * libertySize) / 2,
		),
		times: {
			glyph: '×',
			x: width / 2,
			y: first + line * liveSize + timesSize * 0.475,
			size: timesSize,
		},
		stretch,
		capHeight: cap,
		crowdTop: Math.min(
			height * 0.94,
			Math.max(
				top + nameHeight + height * 0.05,
				height * (portrait ? 0.79 : 0.86),
			),
		),
	}
}

/**
 * The picture of a fan's next concerts that the timetable shares. It is drawn
 * from these values only, so nothing of the fan's account can be in it.
 */
export interface TimetableImage {
	/** One line under the app's name. */
	heading: string
	concerts: readonly TimetableImageConcert[]
	/** The Welcome address as a person reads it: `liverty-music.app/welcome`. */
	address: string
}

export interface TimetableImageConcert {
	date: string
	artists: string
	venue: string
	/** The artist's OKLCH hue, as on the timetable's cards. */
	hue: number
}

const APP_NAME = 'Liverty Music'

// The image's own pixels: 1080 wide, the width chat apps and social feeds
// show without scaling up, and as tall as its concerts need.
const WIDTH = 1080
const MARGIN = 64
const PADDING = 40
const GAP = 24
const RADIUS = 40
const TEXT_WIDTH = WIDTH - 2 * (MARGIN + PADDING)

const BRAND = '"Righteous", "Noto Sans JP", sans-serif'
const PLAIN = '"Noto Sans JP", sans-serif'

interface TextStyle {
	font: string
	lineHeight: number
	colour: string
	maxLines: number
}

const TITLE: TextStyle = {
	font: `400 88px ${BRAND}`,
	lineHeight: 108,
	colour: 'oklch(100% 0 0deg)',
	maxLines: 1,
}
const HEADING: TextStyle = {
	font: `700 44px ${PLAIN}`,
	lineHeight: 64,
	colour: 'oklch(82% 0.22 140deg)',
	maxLines: 2,
}
const DATE: TextStyle = {
	font: `700 36px ${PLAIN}`,
	lineHeight: 50,
	colour: 'oklch(100% 0 0deg / 85%)',
	maxLines: 1,
}
const ARTISTS: TextStyle = {
	font: `400 56px ${BRAND}`,
	lineHeight: 72,
	colour: 'oklch(100% 0 0deg)',
	maxLines: 2,
}
const VENUE: TextStyle = {
	font: `500 34px ${PLAIN}`,
	lineHeight: 48,
	colour: 'oklch(100% 0 0deg / 85%)',
	maxLines: 2,
}
const ADDRESS: TextStyle = {
	font: `700 40px ${PLAIN}`,
	lineHeight: 56,
	colour: 'oklch(100% 0 0deg)',
	maxLines: 1,
}

/** Draw the image as a PNG. */
export async function renderTimetableImage(
	image: TimetableImage,
): Promise<Blob> {
	await loadFonts(image)
	const canvas = document.createElement('canvas')
	const ctx = canvas.getContext('2d')
	if (!ctx) throw new Error('2d canvas unavailable')

	// Lay out first: the height follows from how the text wraps.
	const lines = (text: string, style: TextStyle, width: number): string[] => {
		ctx.font = style.font
		return wrap(text, width, style.maxLines, (s) => ctx.measureText(s).width)
	}
	const heading = lines(image.heading, HEADING, WIDTH - 2 * MARGIN)
	const cards = image.concerts.map((concert) => {
		const texts = [
			{ style: DATE, lines: lines(concert.date, DATE, TEXT_WIDTH) },
			{ style: ARTISTS, lines: lines(concert.artists, ARTISTS, TEXT_WIDTH) },
			{ style: VENUE, lines: lines(concert.venue, VENUE, TEXT_WIDTH) },
		]
		const height = texts.reduce(
			(sum, t) => sum + t.lines.length * t.style.lineHeight,
			2 * PADDING,
		)
		return { hue: concert.hue, texts, height }
	})
	const headerHeight =
		TITLE.lineHeight + heading.length * HEADING.lineHeight + 2 * GAP
	const cardsHeight = cards.reduce((sum, c) => sum + c.height + GAP, 0)
	canvas.width = WIDTH
	canvas.height =
		MARGIN + headerHeight + cardsHeight + GAP + ADDRESS.lineHeight + MARGIN

	ctx.fillStyle = 'oklch(17% 0.03 290deg)'
	ctx.fillRect(0, 0, canvas.width, canvas.height)
	ctx.textBaseline = 'middle'

	const write = (
		text: readonly string[],
		style: TextStyle,
		x: number,
		y: number,
	): number => {
		ctx.font = style.font
		ctx.fillStyle = style.colour
		for (const line of text) {
			ctx.fillText(line, x, y + style.lineHeight / 2)
			y += style.lineHeight
		}
		return y
	}

	let y = write([APP_NAME], TITLE, MARGIN, MARGIN)
	y = write(heading, HEADING, MARGIN, y) + 2 * GAP
	for (const card of cards) {
		const fill = ctx.createLinearGradient(
			MARGIN,
			y,
			WIDTH - MARGIN,
			y + card.height,
		)
		// The timetable card's two hues, darker so small white text reads.
		fill.addColorStop(0, `oklch(52% 0.2 ${card.hue}deg)`)
		fill.addColorStop(1, `oklch(40% 0.16 ${card.hue + 40}deg)`)
		ctx.fillStyle = fill
		ctx.beginPath()
		ctx.roundRect(MARGIN, y, WIDTH - 2 * MARGIN, card.height, RADIUS)
		ctx.fill()
		let textY = y + PADDING
		for (const t of card.texts) {
			textY = write(t.lines, t.style, MARGIN + PADDING, textY)
		}
		y += card.height + GAP
	}
	write([image.address], ADDRESS, MARGIN, y + GAP)

	return new Promise<Blob>((resolve, reject) => {
		canvas.toBlob(
			(blob) => (blob ? resolve(blob) : reject(new Error('toBlob failed'))),
			'image/png',
		)
	})
}

/**
 * A canvas does not wait for web fonts: load the faces for the characters the
 * image draws (Japanese faces come in ranges). A face that cannot be loaded
 * is drawn with the device's own.
 */
async function loadFonts(image: TimetableImage): Promise<void> {
	const text = [
		APP_NAME,
		image.heading,
		image.address,
		...image.concerts.flatMap((c) => [c.date, c.artists, c.venue]),
	].join('')
	await Promise.allSettled(
		[TITLE, HEADING, DATE, ARTISTS, VENUE, ADDRESS].map((style) =>
			document.fonts.load(style.font, text),
		),
	)
}

/**
 * Break `text` into at most `maxLines` lines no wider than `width`, at word
 * boundaries where it can; what does not fit ends in an ellipsis.
 */
export function wrap(
	text: string,
	width: number,
	maxLines: number,
	measure: (s: string) => number,
): string[] {
	const words = [
		...new Intl.Segmenter(undefined, { granularity: 'word' }).segment(text),
	].map((s) => s.segment)
	// A word wider than a whole line is broken between its characters.
	const pieces = words.flatMap((word) =>
		measure(word) > width ? [...word] : [word],
	)
	const lines: string[] = []
	let line = ''
	for (const [i, piece] of pieces.entries()) {
		if (line === '' || measure((line + piece).trimEnd()) <= width) {
			line += piece
			continue
		}
		if (lines.length === maxLines - 1) {
			let cut = [...(line + pieces.slice(i).join(''))]
			while (cut.length > 0 && measure(`${cut.join('').trimEnd()}…`) > width) {
				cut = cut.slice(0, -1)
			}
			return [...lines, `${cut.join('').trimEnd()}…`]
		}
		lines.push(line.trimEnd())
		line = piece.trimStart()
	}
	if (line) lines.push(line.trimEnd())
	return lines
}

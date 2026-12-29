// The layout of a bubble's artist name: which lines it takes inside the round
// bubble and in which font size (OpenSpec `fan/web/route/discovery`, "A bubble
// shows the whole artist name"). Pure, and loaded by the sprite worker too.

// Font size labels are measured at before scaling to the size tried.
export const LABEL_REF_SIZE = 100

/** The canvas font of a bubble label at `size` px. */
export function labelFont(size: number): string {
	return `bold ${size}px system-ui, sans-serif`
}

/** How a bubble label is drawn: its font, its lines and line spacing. */
export interface LabelLayout {
	font: string
	lines: string[]
	lineHeight: number
}

/** A name's font size runs from this share of the bubble's radius… */
export const LABEL_SIZE_SHARE = 0.38
/** …down to this many px. */
export const LABEL_MIN_SIZE = 10
const SIZE_STEP = 0.5
const MAX_LINES = 5
/** Line spacing, in font sizes. */
const LINE_HEIGHT = 1.15
/** Half the height of a line's letters, in font sizes. */
export const LABEL_LETTER_HALF = 0.38
/** The text stays within a circle of this share of the bubble's radius. */
export const LABEL_CIRCLE = 0.97
/** No line is wider than this many radii: 85% of the bubble's width. */
export const LABEL_MAX_WIDTH = 1.7
const ELLIPSIS = '…'

// Japanese and Chinese writing, which may break between any two characters.
const BREAKS_ANYWHERE = /[\u3000-\u30ff\uff00-\uffef\p{Script=Han}]/u
// What no line starts with: closing punctuation, small kana and the long vowel
// mark stay with the character before them.
const NOT_AT_LINE_START =
	/^[、。，．・：；？！ー〜～）」』】〉》］｝〕ぁぃぅぇぉっゃゅょゎァィゥェォッャュョヮヵヶ｡｣､･ｧｨｩｪｫｬｭｮｯｰﾞﾟ,.!?:;)\]}’”]/u

const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' })

function charactersOf(text: string): string[] {
	return Array.from(graphemes.segment(text), (s) => s.segment)
}

/** A piece of a name that a line holds whole unless the name has to be split. */
interface Piece {
	text: string
	/** A space separates it from the piece before it. */
	spaced: boolean
}

/**
 * A name cut where its lines may break: at spaces, and between the characters
 * of Japanese text.
 */
function piecesOf(name: string): Piece[] {
	const pieces: Piece[] = []
	let word = ''
	let spaced = false
	const add = (text: string) => {
		pieces.push({ text, spaced })
		spaced = false
	}
	const endWord = () => {
		if (word) add(word)
		word = ''
	}
	for (const character of charactersOf(name.trim())) {
		if (/^\s+$/u.test(character)) {
			endWord()
			spaced = pieces.length > 0
		} else if (!BREAKS_ANYWHERE.test(character)) {
			word += character
		} else {
			endWord()
			const before = pieces.at(-1)
			if (before && !spaced && NOT_AT_LINE_START.test(character)) {
				before.text += character
			} else {
				add(character)
			}
		}
	}
	endWord()
	return pieces
}

/** The width of each of `count` centred lines in a bubble of `radius`. */
function lineWidths(count: number, size: number, radius: number): number[] {
	const reach = radius * LABEL_CIRCLE
	return Array.from({ length: count }, (_, i) => {
		// The edge of the line's letters that is farther from the centre.
		const far =
			Math.abs(i - (count - 1) / 2) * size * LINE_HEIGHT +
			size * LABEL_LETTER_HALF
		if (far >= reach) return 0
		const chord = 2 * Math.sqrt(reach * reach - far * far)
		return Math.min(radius * LABEL_MAX_WIDTH, chord)
	})
}

/** The width of a text in px, at the size being tried. */
type Width = (text: string) => number

interface Filled {
	lines: string[]
	/** Whether the lines hold the whole name. */
	whole: boolean
	/** The pieces split over two lines, one entry per split. */
	splits: string
}

/** The longest start of `text` within `max`, not leaving a forbidden start. */
function headWithin(
	text: string,
	max: number,
	width: Width,
	keepLastTwo: boolean,
): string {
	const characters = charactersOf(text)
	let count = 0
	let head = ''
	while (count < characters.length && width(head + characters[count]) <= max) {
		head += characters[count++]
	}
	// Rather than a single character for the rest of the word, two.
	if (keepLastTwo && count === characters.length - 1 && count > 1) count--
	while (
		count > 1 &&
		count < characters.length &&
		NOT_AT_LINE_START.test(characters[count])
	) {
		count--
	}
	return characters.slice(0, count).join('')
}

/** Whether a piece is one character of Japanese text, after no space. */
function isLoneable(piece: Piece): boolean {
	return (
		!piece.spaced &&
		BREAKS_ANYWHERE.test(piece.text) &&
		charactersOf(piece.text).length === 1
	)
}

/**
 * Put the pieces into lines of `widths`, as many on a line as fit. A piece too
 * wide for a line of its own ends the filling, or is split when it `maySplit`.
 */
function fill(
	pieces: readonly Piece[],
	widths: readonly number[],
	width: Width,
	maySplit: (piece: string) => boolean,
	keepLastTwo = false,
): Filled {
	const lines: string[] = []
	const splits: number[] = []
	let line = ''
	let index = 0
	let rest = pieces[0]?.text ?? ''
	while (index < pieces.length && lines.length < widths.length) {
		const max = widths[lines.length]
		const joined = line ? line + (pieces[index].spaced ? ' ' : '') + rest : rest
		if (width(joined) <= max) {
			line = joined
			rest = pieces[++index]?.text ?? ''
		} else if (line) {
			// Rather than leave the last character of a Japanese name alone, take
			// the one before it to the next line too.
			if (
				keepLastTwo &&
				index === pieces.length - 1 &&
				isLoneable(pieces[index]) &&
				isLoneable(pieces[index - 1]) &&
				charactersOf(line).length > 2
			) {
				index--
				rest = pieces[index].text
				line = line.slice(0, -rest.length)
			}
			lines.push(line)
			line = ''
		} else {
			const head = maySplit(pieces[index].text)
				? headWithin(rest, max, width, keepLastTwo)
				: ''
			if (!head) break
			lines.push(head)
			rest = rest.slice(head.length)
			splits.push(index)
		}
	}
	if (line && lines.length < widths.length) {
		lines.push(line)
		line = ''
	}
	return {
		lines,
		whole: index >= pieces.length && !line,
		splits: splits.join(),
	}
}

/**
 * Whether a line holds a single character torn from a longer run, as the
 * last 「グ」 of a Japanese name. A one-letter word of the name is not.
 */
function hasLoneCharacter(lines: readonly string[], name: string): boolean {
	const words = new Set(name.split(/\s+/u))
	return lines.some(
		(line) => charactersOf(line).length === 1 && !words.has(line),
	)
}

/**
 * The same number of lines with their widths narrowed evenly, as far as they
 * still hold the name and split nothing else: the lines come out balanced. Of
 * those, the narrowest that leaves no character alone on a line.
 */
function balanced(
	first: Filled,
	widths: readonly number[],
	name: string,
	refill: (widths: number[]) => Filled,
): Filled {
	let narrowest = first
	let narrowestWithoutLone = hasLoneCharacter(first.lines, name)
		? undefined
		: first
	for (let step = 0; step <= 35; step++) {
		const share = 1 - step * 0.02
		const next = refill(widths.map((w) => w * share))
		if (
			!next.whole ||
			next.lines.length !== first.lines.length ||
			next.splits !== first.splits
		) {
			continue
		}
		narrowest = next
		if (!hasLoneCharacter(next.lines, name)) narrowestWithoutLone = next
	}
	return narrowestWithoutLone ?? narrowest
}

/** `line` cut until it ends in "…" within `max`. */
function ellipsized(line: string, max: number, width: Width): string {
	const characters = charactersOf(line)
	const ended = () => characters.join('').trimEnd() + ELLIPSIS
	while (characters.length > 0 && width(ended()) > max) characters.pop()
	return ended()
}

/**
 * Lay out a bubble's artist name: the largest font size from 38% of the radius
 * down to 10 px at which the whole name fits in at most 5 lines inside the
 * circle. A word is split only when no size holds the name whole: first only
 * the words too wide for any line, then any word. A name that still does not
 * fit ends in "…".
 *
 * @param measure - rendered width of `text` in `font` (e.g. ctx.measureText)
 */
export function computeLabelLayout(
	name: string,
	radius: number,
	measure: (text: string, font: string) => number,
): LabelLayout {
	const pieces = piecesOf(name)
	const layout = (size: number, lines: string[]): LabelLayout => ({
		font: labelFont(size),
		lines,
		lineHeight: size * LINE_HEIGHT,
	})
	if (pieces.length === 0) return layout(LABEL_MIN_SIZE, [])

	// Every string is measured once, at one reference size, and scaled to the
	// size being tried: text width grows in proportion to the font size, and
	// switching the canvas font for each size was the costly part (561 ms of
	// measureText for a guest's 30 labels at 4x CPU throttling).
	const refWidths = new Map<string, number>()
	const widthAt =
		(size: number): Width =>
		(text) => {
			let ref = refWidths.get(text)
			if (ref === undefined) {
				ref = measure(text, labelFont(LABEL_REF_SIZE))
				refWidths.set(text, ref)
			}
			return (ref * size) / LABEL_REF_SIZE
		}

	const sizes: number[] = []
	const largest = radius * LABEL_SIZE_SHARE
	for (let size = largest; size > LABEL_MIN_SIZE; size -= SIZE_STEP) {
		sizes.push(size)
	}
	sizes.push(LABEL_MIN_SIZE)

	const never = () => false
	const always = () => true
	// Wider than the widest line at the smallest size: split in any layout.
	const tooWide = (piece: string) =>
		widthAt(LABEL_MIN_SIZE)(piece) > radius * LABEL_MAX_WIDTH

	for (const maySplit of [never, tooWide, always]) {
		for (const size of sizes) {
			const width = widthAt(size)
			for (let count = 1; count <= MAX_LINES; count++) {
				const widths = lineWidths(count, size, radius)
				const found = fill(pieces, widths, width, maySplit)
				if (!found.whole || found.lines.length !== count) continue
				const { lines } =
					count === 1
						? found
						: balanced(found, widths, name, (w) =>
								fill(pieces, w, width, maySplit, true),
							)
				return layout(size, lines)
			}
		}
	}

	// The name does not fit: the most of it at the smallest size. As above, a
	// word too wide for any line is split, or the name would end before it; any
	// word only when nothing is left otherwise.
	const width = widthAt(LABEL_MIN_SIZE)
	for (const maySplit of [tooWide, always]) {
		let most: string[] = []
		for (let count = 1; count <= MAX_LINES; count++) {
			const widths = lineWidths(count, LABEL_MIN_SIZE, radius)
			// An outer line narrower than two letters is not worth having.
			if (widths[0] < LABEL_MIN_SIZE * 2) continue
			const { lines } = fill(pieces, widths, width, maySplit, true)
			if (lines.length < count) continue
			const last = ellipsized(lines[count - 1], widths[count - 1], width)
			// One letter of a split word before the "…" says nothing: fewer lines
			// are better. A Japanese character is a piece of its own.
			const end = last.slice(0, -ELLIPSIS.length)
			if (!BREAKS_ANYWHERE.test(end) && hasLoneCharacter([end], name)) continue
			lines[count - 1] = last
			if (lines.join('').length > most.join('').length) most = lines
		}
		if (most.length > 0) return layout(LABEL_MIN_SIZE, most)
	}
	return layout(LABEL_MIN_SIZE, [ELLIPSIS])
}

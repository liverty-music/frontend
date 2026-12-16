/** One character of a tutorial line, numbered in the order it appears. */
export interface LyricChar {
	readonly char: string
	readonly index: number
	/** A space or a mark: it appears without a note. */
	readonly silent: boolean
}

export interface LyricLine {
	/** Words that are never broken across lines. */
	readonly words: LyricChar[][]
}

/** A Latin word, a space, or one character with the marks that follow it. */
const WORD = /[A-Za-z0-9'’-]+[,.!?]*|\s|.[。、！？]*/gu
const SILENT = /[\s。、！？,.!?'’-]/u
const ASCII_BREAK = /(?<=[\x20-\x7e])\n(?=[\x20-\x7e])/g

/** The lines of `text` (split at newlines), character by character. */
export function toLyrics(text: string): LyricLine[] {
	let index = 0
	const toChar = (char: string): LyricChar => ({
		char,
		index: index++,
		silent: SILENT.test(char),
	})
	return text.split('\n').map((line) => {
		const words: string[] = line.match(WORD) ?? []
		return { words: words.map((word) => Array.from(word, toChar)) }
	})
}

/** The line as a screen reader hears it: the breaks are only visual. */
export function toSpoken(text: string): string {
	return text.replace(ASCII_BREAK, ' ').replace(/\n/g, '')
}

/** One character of a tutorial line, numbered in the order it appears. */
export interface LyricChar {
	readonly char: string
	readonly index: number
	/** A space or a mark: it appears without a note. */
	readonly silent: boolean
}

export interface LyricLine {
	/**
	 * Phrases the wall does not break: a word with the particles and endings
	 * that follow it. One wider than the wall still wraps inside itself.
	 */
	readonly words: LyricChar[][]
}

/** Japanese words as the browser segments them. */
const SEGMENTER = new Intl.Segmenter('ja', { granularity: 'word' })
/** A space, a mark, or a Latin word: each starts a phrase of its own. */
const APART = /^(?:\s+|[。、！？]+|[A-Za-z0-9'’-]+[,.!?]*)$/u
/** Hiragana (particles and endings), with the marks that may follow. */
const ATTACHED = /^[ぁ-ゖー]+[。、！？]*$/u
/** What closes a phrase: nothing attaches after it. */
const CLOSED = /(?:\s|[。、！？])$/u
const SILENT = /[\s。、！？,.!?'’-]/u
const ASCII_BREAK = /(?<=[\x20-\x7e])\n(?=[\x20-\x7e])/g

/**
 * The phrases of one line. CSS cannot find them: every character is a box of
 * its own, so `word-break: auto-phrase` never sees a word.
 */
function toPhrases(line: string): string[] {
	const tokens = line.match(/\s|[A-Za-z0-9'’-]+[,.!?]*|[^\sA-Za-z0-9'’-]+/gu)
	const phrases: string[] = []
	for (const token of tokens ?? []) {
		const segments = APART.test(token)
			? [token]
			: Array.from(SEGMENTER.segment(token), (s) => s.segment)
		for (const segment of segments) {
			const previous = phrases.at(-1)
			const isMark = /^[。、！？]+$/u.test(segment)
			if (
				previous !== undefined &&
				(isMark || (ATTACHED.test(segment) && !CLOSED.test(previous)))
			) {
				phrases[phrases.length - 1] = previous + segment
			} else {
				phrases.push(segment)
			}
		}
	}
	return phrases
}

/** The lines of `text` (split at newlines), character by character. */
export function toLyrics(text: string): LyricLine[] {
	let index = 0
	const toChar = (char: string): LyricChar => ({
		char,
		index: index++,
		silent: SILENT.test(char),
	})
	return text.split('\n').map((line) => {
		return {
			words: toPhrases(line).map((word) => Array.from(word, toChar)),
		}
	})
}

/** The line as a screen reader hears it: the breaks are only visual. */
export function toSpoken(text: string): string {
	return text.replace(ASCII_BREAK, ' ').replace(/\n/g, '')
}

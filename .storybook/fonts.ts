import '@fontsource-variable/noto-sans-jp/wght.css'
import '@fontsource/noto-color-emoji/emoji-400.css'
import '@fontsource/righteous/latin-400.css'
import './fonts.css'
import '../src/styles/brand-typeface/brand-typeface'

const PINNED = new Set([
	'Noto Sans JP Variable',
	'Noto Color Emoji',
	'Righteous',
	'851 Makapop',
])

let loaded: Promise<unknown> | undefined

/**
 * Loads every face of the pinned typefaces before a story renders. The browser
 * would otherwise fetch a subset only once text that needs it is on screen, so
 * a story could measure its layout in the fallback font. `load()` rejects when
 * a file is missing, which fails the story instead of drawing it in another
 * font.
 */
export async function loadStoryFonts(): Promise<void> {
	loaded ??= Promise.all(
		[...document.fonts]
			.filter((face) => PINNED.has(face.family.replaceAll(/["']/g, '')))
			.map((face) => face.load()),
	)
	await loaded
}

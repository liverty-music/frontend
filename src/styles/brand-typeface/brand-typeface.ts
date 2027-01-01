import { BRAND_TYPEFACE_FILES } from './files'

/**
 * Registers the brand typeface when it is imported, which the app does after
 * its first screen. A script does it because the build puts the CSS of every
 * module into the stylesheet the page waits for (docs/toolchain.md, "The
 * build"), and these are 125 rules. The browser fetches a file once a text on
 * the page needs a character of it; until it arrives the text is shown in the
 * next typeface of its stack.
 */
for (const [url, unicodeRange] of BRAND_TYPEFACE_FILES) {
	document.fonts.add(
		new FontFace('851 Makapop', `url("${url}")`, {
			display: 'swap',
			unicodeRange,
		}),
	)
}

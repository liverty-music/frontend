/**
 * The rule of a User's display name (OpenSpec `components/entity/user`
 * "Display name"), the same pattern as the proto's `DisplayName` and the
 * backend's, tested over the same table of examples.
 *
 * It names what may not stand at each place instead of listing what may, so
 * that a code point without a category yet counts as a symbol and an emoji
 * newer than the browser's version of Unicode gets the server's answer.
 *
 * @source proto/liverty_music/entity/v1/user.proto — DisplayName
 */

/** The most Unicode code points a display name holds. */
export const DISPLAY_NAME_MAX_LENGTH = 20

/** Line and paragraph separators, writing direction and blank letters. */
const NEVER =
	'\\p{Cc}\\p{Zl}\\p{Zp}\\u{061C}\\u{200E}\\u{200F}\\u{202A}-\\u{202E}\\u{2066}-\\u{2069}\\u{115F}\\u{1160}\\u{2800}\\u{3164}\\u{FFA0}'

const PATTERN = new RegExp(
	// The first character: no mark, separator, control, format, private use or
	// surrogate, and none of the blank ones.
	'^[^\\p{M}\\p{Z}\\p{Cc}\\p{Cf}\\p{Co}\\p{Cs}\\u{115F}\\u{1160}\\u{2800}\\u{3164}\\u{FFA0}]' +
		`(?:[^${NEVER}]*[^\\p{Z}${NEVER}])?$`,
	'u',
)

/** What is wrong with a display name, or null when it follows the rule. */
export type DisplayNameProblem = 'tooLong' | 'invalid'

export function displayNameProblem(name: string): DisplayNameProblem | null {
	if ([...name].length > DISPLAY_NAME_MAX_LENGTH) return 'tooLong'
	return PATTERN.test(name) ? null : 'invalid'
}

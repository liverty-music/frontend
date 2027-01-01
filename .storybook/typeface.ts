/**
 * The typeface an element's text is set in: the first of its `font-family`,
 * which stories have loaded (`./fonts.ts`), without the "Variable" that the
 * pinned Noto Sans JP has in its name.
 */
export function typefaceOf(element: Element | null): string {
	if (!element) throw new Error('no element to read the typeface of')
	return getComputedStyle(element)
		.fontFamily.split(',')[0]
		.replaceAll('"', '')
		.replace(/ Variable$/, '')
}

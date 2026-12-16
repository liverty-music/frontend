/**
 * Takes the focus off whatever a story left focused, before the accessibility
 * check runs on it. Only while Vitest runs the story: in the Storybook UI the
 * story keeps the focus it took.
 *
 * Chromium aborts the renderer (`map::at:  key not found`, signal 6, which
 * Vitest reports as "Browser connection was closed") when axe has run while an
 * element was focused, at a later focus change or removal of a focused element.
 * The bottom sheet focuses itself on opening, so every story of an open sheet
 * ended that way. Seen in Chrome for Testing 156 and 160, headless shell and
 * full Chromium alike.
 */
export function releaseFocus(): void {
	if (import.meta.env.MODE !== 'test') return
	const focused = document.activeElement
	if (focused instanceof HTMLElement) focused.blur()
}

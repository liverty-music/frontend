/**
 * Keeps Chromium from aborting while a story runs (`map::at:  key not found`,
 * signal 6, which Vitest reports as "Browser connection was closed").
 *
 * When the focus leaves an element in a scroll snap container, Chromium looks
 * up each snap area of the container in a list, and aborts when one is missing.
 * A frame that adds a snap area puts it on the list for the top page only.
 * Vitest and the Storybook UI show a story in an iframe: there the list stays
 * old until a script reads the layout. The bottom sheet adds a snap area in
 * every story, when its `initial-snap` animation ends just after opening.
 *
 * The app runs as the top page and is not affected. Seen in Chrome for Testing
 * 156, 160 and 161; the cause is `UpdateFocusDataForSnapAreas` in Chromium's
 * `paint_layer_scrollable_area.cc`. Remove this file when the stories of
 * `src/styles/story-focus.stories.ts` pass without it.
 *
 * This reads the layout before every focus change, which brings the list up to
 * date.
 */
export function readLayoutBeforeFocusChanges(): void {
	for (const change of ['focus', 'blur'] as const) {
		const original = HTMLElement.prototype[change]
		HTMLElement.prototype[change] = function (
			this: HTMLElement,
			...args: [FocusOptions?]
		): void {
			this.getBoundingClientRect()
			original.apply(this, args as [])
		}
	}
}

/**
 * Takes the focus off whatever a story left focused: removing a focused element
 * with the story looks up the list too, and no `focus` or `blur` call comes
 * first. Only while Vitest runs the story: in the Storybook UI it keeps the focus
 * it took.
 */
export function releaseFocus(): void {
	if (import.meta.env.MODE !== 'test') return
	const focused = document.activeElement
	if (focused instanceof HTMLElement) focused.blur()
}

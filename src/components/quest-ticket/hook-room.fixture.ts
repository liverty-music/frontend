import { expect } from 'storybook/test'

/**
 * The hook lines wider than the room between the edges of their ticket.
 * `paper` is the box whose width the ticket sets and whose padding is that
 * room's: a line's own box, and a grid inside the paper, widen with the line.
 */
export function linesPastTheEdge(
	hook: HTMLElement,
	paper: HTMLElement,
): string[] {
	const style = getComputedStyle(paper)
	const room =
		paper.clientWidth -
		Number.parseFloat(style.paddingInlineStart) -
		Number.parseFloat(style.paddingInlineEnd)
	return [...hook.querySelectorAll<HTMLElement>(':scope > span')]
		.filter((line) => line.scrollWidth > room)
		.map(
			(line) =>
				`"${line.textContent?.trim()}" takes ${line.scrollWidth} of ${room} px in a window of ${window.innerWidth} px`,
		)
}

/** The line gets no space between scripts, which its size does not count. */
export function expectNoAutospace(root: HTMLElement, line: string): void {
	const el = root.querySelector(line)
	if (!el) throw new Error(`no ${line}`)
	expect(getComputedStyle(el).getPropertyValue('text-autospace')).toBe(
		'no-autospace',
	)
}

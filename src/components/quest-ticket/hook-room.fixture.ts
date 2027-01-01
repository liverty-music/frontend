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

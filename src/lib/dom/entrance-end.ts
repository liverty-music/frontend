/**
 * Resolves when the animations that bring `element` on screen have ended: its
 * own and its ancestors', such as a sheet's rise. Loops and scroll-driven
 * animations are not waited for.
 */
export async function entranceEnd(element: Element): Promise<void> {
	// One frame first: a container shown in the same task has no animation yet.
	await new Promise(requestAnimationFrame)
	const ends: Promise<unknown>[] = []
	for (let node: Element | null = element; node; node = node.parentElement) {
		for (const animation of node.getAnimations?.() ?? []) {
			const end = animation.effect?.getComputedTiming().endTime
			// A replaced or cancelled animation rejects; it has ended all the same.
			if (Number.isFinite(end)) ends.push(animation.finished.catch(() => null))
		}
	}
	await Promise.all(ends)
}

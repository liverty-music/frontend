/**
 * Resolves once the element's running transitions and animations have ended or
 * been cancelled. Reading them flushes pending styles, so a change made just
 * before the call is included; with motion reduced there may be none, and it
 * resolves at once. An animation that repeats forever never ends: wait on an
 * element that has none.
 */
export async function animationsFinished(
	element: Element,
	options?: GetAnimationsOptions,
): Promise<void> {
	const running = element.getAnimations?.(options) ?? []
	await Promise.allSettled(running.map((animation) => animation.finished))
}

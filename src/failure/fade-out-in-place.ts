/**
 * Fades `element` out where it stands, for a component's `detaching`: it keeps
 * its place on the screen and takes no room, so what replaces it never moves
 * (OpenSpec `components/infrastructure/fan/web/global/ui-primitives` "A page
 * error comes and goes by fading"). What arrives in the same parent with
 * `content-arrive` waits for the fade to end. Pass `before`, where it stood,
 * when its replacement may already have moved it.
 */
export async function fadeOutInPlace(
	element: HTMLElement,
	before: DOMRect = element.getBoundingClientRect(),
): Promise<void> {
	const parent = element.parentElement
	if (!parent || before.width === 0 || before.height === 0) return

	const styles = getComputedStyle(element)
	const duration = milliseconds(
		styles.getPropertyValue('--md-sys-motion-spring-effects-fast-duration'),
	)
	if (duration === 0) return

	Object.assign(element.style, {
		position: 'absolute',
		insetBlock: '0 auto',
		insetInline: '0 auto',
		margin: '0',
		boxSizing: 'border-box',
		inlineSize: `${before.width}px`,
		blockSize: `${before.height}px`,
		pointerEvents: 'none',
	})
	// Its containing block is whichever ancestor is positioned or contained:
	// measure where it landed instead of finding out which.
	const landed = element.getBoundingClientRect()
	element.style.insetBlockStart = `${before.top - landed.top}px`
	element.style.insetInlineStart = `${before.left - landed.left}px`

	parent.style.setProperty('--content-arrive-after', `${duration}ms`)
	try {
		await element.animate([{ opacity: styles.opacity }, { opacity: 0 }], {
			duration,
			easing:
				styles.getPropertyValue('--md-sys-motion-spring-effects-fast').trim() ||
				'linear',
			fill: 'forwards',
		}).finished
	} catch {
		// Cancelled: the element is gone already.
	} finally {
		// The delay belongs to this one arrival. It goes once that has ended: a
		// fade under way would jump.
		setTimeout(
			() => parent.style.removeProperty('--content-arrive-after'),
			ARRIVAL_MS,
		)
	}
}

/** Longer than any arrival: a list's rows end within 400 ms. */
const ARRIVAL_MS = 500

function milliseconds(value: string): number {
	const text = value.trim()
	const number = Number.parseFloat(text)
	if (Number.isNaN(number)) return 0
	return text.endsWith('ms') ? number : number * 1000
}

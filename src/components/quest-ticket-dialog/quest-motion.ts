/*
 * The moves of the opened quest ticket, with the keyframes, durations and
 * easings of the approved prototype (OpenSpec change
 * offer-quests-on-the-timetable, prototype/app.js). The owner approved them as
 * they are, so change them only with the prototype. Under `still` (reduced
 * motion) each move jumps to its end.
 */

/** Runs a Web Animation and resolves when it ends or is cancelled. */
export async function move(
	element: Element,
	frames: Keyframe[],
	options: KeyframeAnimationOptions,
	still: boolean,
): Promise<void> {
	const animation = element.animate(
		frames,
		still ? { duration: 1, fill: 'both' } : { fill: 'both', ...options },
	)
	try {
		await animation.finished
	} catch {
		// Cancelled: the ticket left the screen.
	}
}

/** The transform that lays the opened ticket exactly over the small one. */
export function overSmall(
	from: Element,
	big: HTMLElement,
): { shift: string; scale: string; tilt: string } {
	// The button's box: the paper's own is wider by its tilt, applied below.
	const small = (from.closest('button') ?? from).getBoundingClientRect()
	const width = big.offsetWidth
	const height = big.offsetHeight
	const x = window.innerWidth / 2
	const y = window.innerHeight / 2
	return {
		shift: `translate3d(${small.left + small.width / 2 - x}px, ${small.top + small.height / 2 - y}px, 0)`,
		scale: `scale(${small.width / width}, ${small.height / height})`,
		tilt: getComputedStyle(from).rotate.replace('none', '0deg'),
	}
}

const between = (from: number, to: number): number =>
	from + Math.random() * (to - from)

/** The paper bits thrown as the stub tears off. */
export function throwBits(
	into: HTMLElement,
	stub: Element,
	colours: readonly string[],
): void {
	const box = stub.getBoundingClientRect()
	for (let i = 0; i < 34; i++) {
		const bit = document.createElement('i')
		const x = box.left + between(0.05, 0.95) * box.width
		const y = box.top
		const dx = between(-120, 120)
		const lift = between(60, 250)
		const turn = between(-720, 720)
		bit.className = 'bit'
		bit.setAttribute('aria-hidden', 'true')
		bit.style.setProperty('--_w', `${between(4, 11)}px`)
		bit.style.setProperty('--_h', `${between(4, 9)}px`)
		bit.style.setProperty(
			'--_c',
			colours[Math.floor(Math.random() * colours.length)],
		)
		into.append(bit)
		const flight = bit.animate(
			[
				{
					transform: `translate(${x}px, ${y}px)`,
					opacity: 1,
					easing: 'cubic-bezier(.1,.7,.4,1)',
				},
				{
					transform: `translate(${x + dx * 0.7}px, ${y - lift}px) rotate3d(1,.6,.3,${turn * 0.5}deg)`,
					opacity: 1,
					offset: 0.32,
					easing: 'cubic-bezier(.5,0,.8,.7)',
				},
				{
					transform: `translate(${x + dx * 1.3}px, ${y + 420}px) rotate3d(1,.6,.3,${turn}deg)`,
					opacity: 0.9,
				},
			],
			{ duration: between(1300, 2300), fill: 'both' },
		)
		// A dialog closed early cancels the flight, which rejects.
		const remove = (): void => bit.remove()
		flight.finished.then(remove, remove)
	}
}

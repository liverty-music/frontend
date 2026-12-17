/**
 * Where the action menu's items go: a circular arc from the FAB, starting
 * straight up and bending to the dominant-hand side, with the items a fixed
 * step apart along it (OpenSpec global/action-menu).
 *
 * The bend is as strong as the screen allows: the last item reaches
 * `MAX_REACH` to the side, or as far as keeps it `EDGE` inside a narrower
 * screen. Geometry is computed here because a CSS `path()` takes no
 * viewport-relative lengths.
 */

/** Distance between neighbouring items along the arc: 48 px icons, 6 px apart. */
export const STEP = 54
/** Extra before the first item, so that it clears the FAB's focus ring. */
export const LEAD = 8
/**
 * Past this the items at the top are so nearly side by side that their
 * labels, stacked above them, run into each other.
 */
const MAX_BEND = (56 * Math.PI) / 180
/** Keeps the first item clear of the FAB when the menu is short. */
const MIN_RADIUS = 124
/** The farthest an item's centre goes to the side of the FAB's. */
const MAX_REACH = 150
/** Half an icon and the 16 px margin. */
const EDGE = 24 + 16
/** Above this angle items run side by side enough that a label goes up. */
const RAISE_LABEL_ABOVE = (35 * Math.PI) / 180

export type ThumbArc = {
	/** `path()` data from the FAB's centre. */
	readonly path: string
	/** The same as a CSS `offset-path` value. */
	readonly offsetPath: string
	readonly places: readonly {
		/** Distance along the arc, in px. */
		readonly distance: number
		/** The same as a CSS `offset-distance` value. */
		readonly offset: string
		/** Whether the label sits diagonally above the icon. */
		readonly raised: boolean
	}[]
}

export function thumbArc(
	count: number,
	viewportWidth: number,
	handed: 'left' | 'right',
): ThumbArc {
	const length = LEAD + count * STEP
	const reach = Math.min(MAX_REACH, viewportWidth / 2 - EDGE)
	// The bend whose end lies `reach` to the side. The reach of an arc of a
	// given length grows with its bend up to 134°, so bisection finds it.
	let low = 0
	let high = MAX_BEND
	for (let i = 0; i < 30; i++) {
		const bend = (low + high) / 2
		if ((length / bend) * (1 - Math.cos(bend)) <= reach) low = bend
		else high = bend
	}
	const radius = Math.max(MIN_RADIUS, length / low)
	const bend = length / radius
	const side = handed === 'left' ? -1 : 1
	const x = side * radius * (1 - Math.cos(bend))
	const y = -radius * Math.sin(bend)
	const r = radius.toFixed(1)
	const path = `M0 0 A ${r} ${r} 0 0 ${handed === 'left' ? 0 : 1} ${x.toFixed(1)} ${y.toFixed(1)}`
	return {
		path,
		offsetPath: `path("${path}")`,
		places: Array.from({ length: count }, (_, i) => {
			const distance = LEAD + (i + 1) * STEP
			return {
				distance,
				offset: `${distance}px`,
				raised: distance / radius > RAISE_LABEL_ABOVE,
			}
		}),
	}
}

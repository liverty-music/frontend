import { MAX_BUBBLES } from '../../services/bubble-invariants'
import { maxOrbRadius, orbRadiusAt } from './stage-effects'

/**
 * How the bubble field is laid out for its measured size: where the bubbles'
 * floor lies, how many bubbles it shows, and how large the orb grows. Worked
 * out once per field size by the canvas, from the canvas size and the orb's
 * baseline, so every part of the field reads the same measurement.
 */
export interface FieldLayout {
	/** The floor no bubble crosses, in px from the field's top. */
	floorY: number
	/** How many of the field's leading members are shown. */
	displayCount: number
	/** The orb's largest radius, reached at follow 5. */
	maxOrbRadius: number
}

/** The follow count whose orb the floor clears. */
const FLOOR_CLEARS_FOLLOWS = 3
/** Space between the floor and the top of the orb it clears. */
const FLOOR_GAP = 20
/** The share of the area above the floor the bubbles cover. */
const FILL_RATIO = 0.75
/**
 * The mean area of a bubble, π times the mean of r² for a radius uniform in
 * 30 to 45 px (π × 1,425).
 */
const MEAN_BUBBLE_AREA = 4480
/** The fewest bubbles a field shows, however small. */
export const MIN_DISPLAY_COUNT = 15

/**
 * Lay out a `width` × `height` bubble field whose orb stands `baseline` px
 * above the field's bottom edge. The floor sits 20 px above the top of the
 * 3-follow orb, and never within `clearance` px of the bottom edge (where
 * the page places something beside the orb, such as Discovery's swap tile);
 * it does not move as the orb grows. The field shows 75 % of the area above
 * the floor divided by the mean bubble area, from 15 to 50.
 */
export function fieldLayout(
	width: number,
	height: number,
	baseline: number,
	clearance = 0,
): FieldLayout {
	const floorY = Math.min(
		height -
			baseline -
			2 * orbRadiusAt(FLOOR_CLEARS_FOLLOWS, height) -
			FLOOR_GAP,
		height - clearance,
	)
	const fits = Math.floor(
		(FILL_RATIO * width * Math.max(0, floorY)) / MEAN_BUBBLE_AREA,
	)
	return {
		floorY,
		displayCount: Math.min(MAX_BUBBLES, Math.max(MIN_DISPLAY_COUNT, fits)),
		maxOrbRadius: maxOrbRadius(height),
	}
}

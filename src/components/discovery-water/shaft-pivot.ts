/** Where a shaft of light hangs from, in px from the water's left edge: the
 * middle of its top edge, about which it sways. Its place is given in a water
 * 412 px wide, and its left edge keeps that share of any other width; the shaft
 * itself is as wide on every screen. */
export function shaftPivotX(x: number, size: number, width: number): number {
	const half = 75 * size
	return ((x + 60 - half) / 412) * width + half
}

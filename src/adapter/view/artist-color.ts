const SATURATION = 65
const LIGHTNESS = 60

/**
 * Compute a deterministic hue (0-359) from an artist name.
 */
export function artistHue(name: string): number {
	let hash = 0
	for (const char of name) {
		hash = ((hash << 5) - hash + char.charCodeAt(0)) | 0
	}
	return ((hash % 360) + 360) % 360
}

/**
 * The two colours of an artist's card on the Tier view and in the tier list
 * image, from the start corner to the end corner.
 */
export function artistTileColors(hue: number): readonly [string, string] {
	return [`hsl(${hue} 78% 42%)`, `hsl(${hue + 45} 78% 28%)`]
}

/**
 * Compute a deterministic HSL color string from an artist name.
 */
export function artistColor(name: string): string {
	return `hsl(${artistHue(name)}, ${SATURATION}%, ${LIGHTNESS}%)`
}

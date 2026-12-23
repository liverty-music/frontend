/** The brand's colours as linear sRGB light, which the shaders calculate in. */
export type Light = readonly [red: number, green: number, blue: number]

export interface BrandLight {
	readonly magenta: Light
	readonly lime: Light
	readonly blue: Light
}

/**
 * Reads the brand colours from the stylesheet. A token that is missing or
 * written in another notation fails loudly: the film would otherwise be drawn
 * in a colour nobody chose.
 */
export function readBrandLight(
	root: Element = document.documentElement,
): BrandLight {
	const style = getComputedStyle(root)
	const read = (token: string): Light => {
		const value = style.getPropertyValue(token).trim()
		const parts =
			/^oklch\(\s*([\d.]+)%\s+([\d.]+)\s+([\d.]+)(?:deg)?\s*\)$/.exec(value)
		if (!parts) throw new Error(`${token} is not an oklch() colour: "${value}"`)
		return lightOf(Number(parts[1]) / 100, Number(parts[2]), Number(parts[3]))
	}
	return {
		magenta: read('--color-brand-primary'),
		lime: read('--color-brand-accent'),
		blue: read('--color-brand-secondary'),
	}
}

/**
 * The least light a colour keeps in every channel. A channel at exactly 0
 * leaves a hard, dark edge where the film's soft light meets a letter.
 */
const LEAST = 0.004

/** OKLCH as linear sRGB, with the chroma lowered until sRGB can show it. */
export function lightOf(lightness: number, chroma: number, hue: number): Light {
	const inside = (c: number): boolean =>
		oklchToLinear(lightness, c, hue).every((v) => v >= 0 && v <= 1)
	let low = 0
	let high = chroma
	if (inside(chroma)) low = chroma
	else {
		for (let i = 0; i < 20; i++) {
			const middle = (low + high) / 2
			if (inside(middle)) low = middle
			else high = middle
		}
	}
	const [red, green, blue] = oklchToLinear(lightness, low, hue)
	return [Math.max(red, LEAST), Math.max(green, LEAST), Math.max(blue, LEAST)]
}

/** Björn Ottosson's OKLab to linear sRGB (https://bottosson.github.io/posts/oklab/). */
function oklchToLinear(lightness: number, chroma: number, hue: number): Light {
	const angle = (hue * Math.PI) / 180
	const a = chroma * Math.cos(angle)
	const b = chroma * Math.sin(angle)
	const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3
	const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3
	const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3
	return [
		4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
		-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
		-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
	]
}

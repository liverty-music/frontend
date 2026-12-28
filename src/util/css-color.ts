/**
 * The colour of a design token as `#rrggbb`, for a consumer that reads neither
 * custom properties nor `oklch()` (Stripe's card form, which runs in a frame of
 * its own). The browser converts the token to sRGB on a probe element. A token
 * that is missing or not an opaque colour fails loudly: the consumer would
 * otherwise be drawn in a colour nobody chose.
 */
export function tokenColorHex(token: `--${string}`): string {
	const probe = document.createElement('span')
	probe.style.color = `color(from var(${token}) srgb r g b)`
	document.body.append(probe)
	const color = getComputedStyle(probe).color
	probe.remove()
	const channels = /^color\(srgb (\S+) (\S+) (\S+)\)$/.exec(color)
	if (!channels) throw new Error(`${token} is not an opaque colour: "${color}"`)
	return `#${channels
		.slice(1)
		.map((channel) =>
			// A wide-gamut colour lies outside sRGB's 0 to 1.
			Math.round(Math.min(1, Math.max(0, Number(channel))) * 255)
				.toString(16)
				.padStart(2, '0'),
		)
		.join('')}`
}

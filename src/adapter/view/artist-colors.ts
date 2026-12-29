/**
 * The one definition of an artist's colours (design-tokens "Artist colours").
 *
 * Every colour is derived from the artist's hue alone. The table below names
 * each colour by what it is used for. Three kinds of reader share it:
 *
 * - CSS reads the generated `src/styles/artist-palette.css`
 *   (`bun scripts/generate-artist-palette.ts`), which declares
 *   `--artist-<use>` on every element that sets `--artist-hue` inline.
 * - A canvas painter on the main thread calls `artistColor(use, hue)`.
 * - The bubbles' Worker calls it too: this module touches no DOM.
 */

/** Compute a deterministic hue (0-359) from an artist name. */
export function artistHue(name: string): number {
	let hash = 0
	for (const char of name) {
		hash = ((hash << 5) - hash + char.charCodeAt(0)) | 0
	}
	return ((hash % 360) + 360) % 360
}

interface ColorSpec {
	/** Lightness in percent. */
	readonly l: number
	readonly c: number
	/** Degrees added to the artist's hue. */
	readonly dh: number
	/** Alpha in percent; omitted for opaque. */
	readonly a?: number
}

const spec = (l: number, c: number, dh = 0, a?: number): ColorSpec => ({
	l,
	c,
	dh,
	a,
})

/** The table of uses. Add a colour here and regenerate the stylesheet. */
export const ARTIST_COLORS = {
	// The card fill, diagonal from `from` to `to`: the timetable's unmatched
	// card, the Tier view's card and the images' cards.
	'card-fill-from': spec(80, 0.26),
	'card-fill-to': spec(74, 0.26, 40),
	// The matched card's fill, and its border, glow and beam.
	'lit-fill-from': spec(74, 0.26),
	'lit-fill-to': spec(63, 0.247, 40),
	'lit-white': spec(98, 0.05),
	'lit-bright': spec(80, 0.4),
	'lit-mid': spec(65, 0.3),
	'lit-dim': spec(55, 0.2),
	'lit-glow': spec(75, 0.4, 0, 50),
	'lit-spill': spec(60, 0.3, 0, 25),
	'beam-top': spec(95, 0.1, 0, 80),
	'beam-mid': spec(80, 0.2, 0, 40),
	// The laser beam down to a matched card: its body is the card's fill, side
	// by side, and its two edges the card's border.
	'laser-from': spec(74, 0.26, 0, 14),
	'laser-to': spec(63, 0.247, 40, 14),
	'laser-edge': spec(80, 0.4, 0, 25),
	// The list view's 🔥 dots and the light that spreads from them.
	accent: spec(75, 0.26),
	// The dark ring behind white text on a fill of the artist's hue.
	halo: spec(15, 0.04),
	// The halo's soft outer shadow; the contrast check ignores it.
	'halo-soft': spec(15, 0.04, 0, 60),
	// The live lineup poster's glowing names.
	'poster-name': spec(90, 0.1),
	'poster-glow': spec(65, 0.28),
	// A Discovery bubble's body: a pale film, see-through at its centre and
	// coloured towards its edge, from the centre outwards (route/discovery
	// "Artist bubbles look like soft foam").
	'bubble-film-centre': spec(84, 0.221, 0, 21),
	'bubble-film-inner': spec(85, 0.247, 0, 31.5),
	'bubble-film-body': spec(87, 0.26, 0, 51.8),
	'bubble-film-edge': spec(88, 0.247, 8, 58.8),
	'bubble-film-fade': spec(90, 0.221, 12, 28),
	// The bubble's burst, its particles and the orb's colour layers, and the
	// glow a bubble bleeds in from.
	'bubble-core': spec(94, 0.156, 0, 92),
	'bubble-mid': spec(78, 0.26, 0, 85),
	'bubble-edge': spec(58, 0.229, 30, 70),
	'bubble-glow': spec(80, 0.26, 0, 60),
	// The virtual ticket and the tear tickets.
	'ticket-paper': spec(96, 0.03),
	'ticket-ink': spec(22, 0.04),
	'ticket-ink-muted': spec(50, 0.06),
	'ticket-rule': spec(22, 0.04, 0, 18),
	'ticket-cover': spec(30, 0.12),
	'ticket-shadow': spec(70, 0.2, 0, 45),
	'ticket-stub-shadow': spec(70, 0.2, 0, 35),
	'ticket-back-ink-muted': spec(48, 0.06),
	'ticket-back-rule': spec(80, 0.06),
} as const satisfies Record<string, ColorSpec>

export type ArtistColorUse = keyof typeof ARTIST_COLORS

const USES = Object.keys(ARTIST_COLORS) as ArtistColorUse[]

function wrap(hue: number): number {
	return ((hue % 360) + 360) % 360
}

function round(value: number): number {
	return Math.round(value * 1000) / 1000
}

/**
 * An `oklch()` string for a use at a hue, for canvas painters. A painter that
 * fades a colour passes `alpha` (0 to 1), which replaces the table's.
 */
export function artistColor(
	use: ArtistColorUse,
	hue: number,
	alpha?: number,
): string {
	const { l, c, dh, a } = ARTIST_COLORS[use]
	const percent = alpha === undefined ? a : round(alpha * 100)
	const alphaPart = percent === undefined ? '' : ` / ${percent}%`
	return `oklch(${l}% ${c} ${round(wrap(hue + dh))}${alphaPart})`
}

/**
 * The stylesheet text: for each use, `--artist-<use>` computed from
 * `--artist-hue` on the element that sets it. A `var()` inside a custom
 * property resolves where it is declared, so the declarations sit on that
 * element and its descendants inherit the results.
 */
export function artistPaletteCss(): string {
	const lines = USES.map((use) => {
		const { l, c, dh, a } = ARTIST_COLORS[use]
		const hue =
			dh === 0 ? 'var(--artist-hue)' : `calc(var(--artist-hue) + ${dh})`
		const alpha = a === undefined ? '' : ` / ${a}%`
		const color = `${l}% ${c} ${hue}${alpha}`
		const line = `\t--artist-${use}: oklch(${color});`
		// Wrapped where `bun fmt` wraps: past 80 columns, the block's tab and
		// the line's counting two each.
		return line.length + 3 <= 80
			? line
			: `\t--artist-${use}: oklch(\n\t\t\t${color}\n\t\t);`
	})
	// design.md decision 6: two tight shadows carry the contrast, the soft one
	// shapes the look. Written as one list, so a text-shadow takes it whole.
	const halo = [
		'0 0 0.08em var(--artist-halo),',
		'0 0 0.08em var(--artist-halo),',
		'0 0 0.4em var(--artist-halo-soft)',
	]
	return `/* Generated by scripts/generate-artist-palette.ts from src/adapter/view/artist-colors.ts. Do not edit. */
/* stylelint-disable no-unknown-custom-properties -- --artist-hue is set inline by the templates from the artist's name */
@layer tokens {
	[style*="--artist-hue"] {
${lines.map((line) => `\t${line}`).join('\n')}
\t\t--artist-halo-shadow:\n\t\t\t${halo[0]} ${halo[1]}\n\t\t\t${halo[2]};
	}
}
`
}

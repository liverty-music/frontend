// @vitest-environment node

import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import {
	ARTIST_COLORS,
	artistColor,
	type ArtistColorUse,
	artistHue,
	artistPaletteCss,
} from './artist-colors'

// oklch -> linear sRGB, clipped the way Chrome draws an out-of-gamut colour.
function oklchToLinear(l: number, c: number, h: number): number[] {
	const a = c * Math.cos((h * Math.PI) / 180)
	const b = c * Math.sin((h * Math.PI) / 180)
	const l_ = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3
	const m_ = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3
	const s_ = (l - 0.0894841775 * a - 1.291485548 * b) ** 3
	return [
		4.0767416621 * l_ - 3.3077115913 * m_ + 0.2309699292 * s_,
		-1.2684380046 * l_ + 2.6097574011 * m_ - 0.3413193965 * s_,
		-0.0041960863 * l_ - 0.7034186147 * m_ + 1.707614701 * s_,
	]
}

function toSrgb(linear: number): number {
	const v = Math.min(1, Math.max(0, linear))
	return v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055
}

function srgb(use: ArtistColorUse, hue: number): number[] {
	const { l, c, dh } = ARTIST_COLORS[use]
	return oklchToLinear(l / 100, c, (hue + dh) % 360).map(toSrgb)
}

function luminanceOf(rgb: number[]): number {
	const [r, g, b] = rgb.map((v) =>
		v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4,
	)
	return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

function contrast(a: number, b: number): number {
	const [hi, lo] = a > b ? [a, b] : [b, a]
	return (hi + 0.05) / (lo + 0.05)
}

// axe-core 4.14.1 counts a text-shadow with a blur under 0.1em at alpha
// 0.185 / (blur / fontSize + 0.4) and composites the shadows over the
// background (design.md decision 6): two shadows of 0.08em.
const AXE_SHADOW_ALPHA = 0.185 / (0.08 + 0.4)

function underHalo(fill: number[], halo: number[]): number[] {
	let color = fill
	for (let i = 0; i < 2; i++) {
		color = color.map(
			(v, k) => v * (1 - AXE_SHADOW_ALPHA) + halo[k] * AXE_SHADOW_ALPHA,
		)
	}
	return color
}

describe('artistHue', () => {
	// @spec components/infrastructure/fan/web/route/my-artists "Same artist, same color"
	it('returns the values it always returned', () => {
		const expected: Record<string, number> = {
			'': 0,
			Radiohead: 51,
			Coldplay: 56,
			Ado: 156,
			ビートルズ: 286,
			'ずっと真夜中でいいのに。': 231,
		}
		for (const [name, hue] of Object.entries(expected)) {
			expect(artistHue(name), name).toBe(hue)
		}
	})

	// @spec components/infrastructure/fan/web/route/my-artists "Different artists, different hues"
	it('gives different names different hues', () => {
		expect(artistHue('Radiohead')).not.toBe(artistHue('Coldplay'))
	})

	// @spec components/infrastructure/fan/web/route/my-artists "Artist with an empty name"
	it('handles the empty name', () => {
		expect(artistHue('')).toBe(0)
	})
})

describe('artistColor', () => {
	it('returns the values the table gives at a hue', () => {
		expect(artistColor('card-fill-from', 210)).toBe('oklch(80% 0.26 210)')
		expect(artistColor('card-fill-to', 350)).toBe('oklch(74% 0.26 30)')
		expect(artistColor('lit-fill-from', 10)).toBe('oklch(74% 0.26 10)')
		expect(artistColor('lit-glow', 10)).toBe('oklch(75% 0.4 10 / 50%)')
		expect(artistColor('ticket-paper', 120)).toBe('oklch(96% 0.03 120)')
		expect(artistColor('ticket-ink', 120)).toBe('oklch(22% 0.04 120)')
		expect(artistColor('ticket-rule', 120)).toBe('oklch(22% 0.04 120 / 18%)')
	})
})

describe('the chroma limit', () => {
	const limited = (Object.keys(ARTIST_COLORS) as ArtistColorUse[]).filter(
		(use) => /^(card-fill|lit-fill|bubble)-|^accent$/.test(use),
	)

	// @spec components/infrastructure/fan/web/global/design-tokens "Every fill is within the limit"
	it('keeps the card fills, the accent and the bubble at 0.26 or less on every hue', () => {
		const over = new Set<string>()
		for (let hue = 0; hue < 360; hue++) {
			for (const use of limited) {
				const chroma = Number(artistColor(use, hue).split(' ')[1])
				if (!(chroma <= 0.26)) over.add(`${use}: ${chroma}`)
			}
		}
		expect(limited).toContain('accent')
		expect([...over]).toEqual([])
	})
})

describe('the halo', () => {
	// @spec components/infrastructure/fan/web/global/design-tokens "Readable on every hue"
	it('measures at least 4.5:1 against both ends of the card fill on every hue', () => {
		for (let hue = 0; hue < 360; hue++) {
			const halo = luminanceOf(srgb('halo', hue))
			for (const fill of ['card-fill-from', 'card-fill-to'] as const) {
				expect(
					contrast(halo, luminanceOf(srgb(fill, hue))),
					`${fill} @${hue}`,
				).toBeGreaterThanOrEqual(4.5)
			}
		}
	})

	// The lit fill is darker, so the halo colour alone measures as low as 4.05:1
	// there (and black as low as 4.3:1); white text over the lit fill under the
	// halo's two tight shadows, as axe composites them, is what reaches 4.5:1.
	it('brings white text on both ends of the lit fill to at least 4.5:1 on every hue', () => {
		for (let hue = 0; hue < 360; hue++) {
			const halo = srgb('halo', hue)
			for (const fill of ['lit-fill-from', 'lit-fill-to'] as const) {
				const under = luminanceOf(underHalo(srgb(fill, hue), halo))
				expect(contrast(1, under), `${fill} @${hue}`).toBeGreaterThanOrEqual(
					4.5,
				)
			}
		}
	})
})

describe('artist-palette.css', () => {
	// The stylesheet the templates read is the one the table generates.
	it('equals what artistPaletteCss() generates', () => {
		const committed = readFileSync(
			join(__dirname, '../../styles/artist-palette.css'),
			'utf8',
		)
		expect(committed).toBe(artistPaletteCss())
	})
})

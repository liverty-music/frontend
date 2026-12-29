import { describe, expect, it, vi } from 'vitest'

import {
	ARTIST_COLORS,
	artistColor,
	artistHue,
} from '../../adapter/view/artist-colors'
import { paintBubbleBody, paintLabel } from './sprite-paint'

/** A context that keeps the colours of its gradients and of what it writes. */
function context() {
	const stops: string[] = []
	const written: { fill: string; shadow: string }[] = []
	const ctx = {
		font: '',
		fillStyle: '' as unknown,
		shadowColor: '',
		createRadialGradient: () => ({
			addColorStop: (_: number, color: string) => stops.push(color),
		}),
		fillText: vi.fn(() =>
			written.push({
				fill: String(ctx.fillStyle),
				shadow: String(ctx.shadowColor),
			}),
		),
		measureText: (text: string) => ({ width: text.length * 8 }),
		save: vi.fn(),
		restore: vi.fn(),
		beginPath: vi.fn(),
		arc: vi.fn(),
		fill: vi.fn(),
		stroke: vi.fn(),
		strokeText: vi.fn(),
	}
	return { ctx: ctx as unknown as CanvasRenderingContext2D, stops, written }
}

const body = (name: string) => {
	const { ctx, stops } = context()
	paintBubbleBody(ctx, 0, 0, 40, artistHue(name))
	return stops
}

describe('an artist bubble', () => {
	it(`@spec components/infrastructure/fan/web/global/design-tokens "Discovery's bubbles"`, () => {
		const hue = artistHue('Vaundy')
		// The radial look in the artist's bubble colours.
		expect(body('Vaundy')).toEqual([
			artistColor('bubble-film-centre', hue),
			artistColor('bubble-film-inner', hue),
			artistColor('bubble-film-body', hue),
			artistColor('bubble-film-edge', hue),
			artistColor('bubble-film-fade', hue),
			artistColor('bubble-film-fade', hue, 0),
		])
		// With the card fill's chroma where its colour is strongest.
		expect(ARTIST_COLORS['bubble-film-body'].c).toBe(
			ARTIST_COLORS['card-fill-from'].c,
		)

		const { ctx, written } = context()
		paintLabel(
			ctx,
			{ font: '16px sans-serif', lines: ['Vaundy'], lineHeight: 18 } as never,
			40,
			0,
			0,
			hue,
		)
		// Its name is white with the halo.
		expect(written.at(-1)?.fill).toBe('white')
		expect(written.map((w) => w.shadow)).toContain(artistColor('halo', hue))
	})

	it('@spec components/infrastructure/fan/web/route/discovery "Per-artist bubble color differentiation"', () => {
		const fields = ['Vaundy', 'Radiohead', 'Coldplay', 'Ado'].map((name) =>
			body(name).join(),
		)

		expect(new Set(fields).size).toBe(fields.length)
		// Derived from the name alone.
		expect(body('Vaundy').join()).toBe(fields[0])
	})
})

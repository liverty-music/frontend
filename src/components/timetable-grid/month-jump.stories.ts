import {
	defineAureliaStory,
	type Meta,
	type StoryObj,
} from '@aurelia/storybook'
import { expect } from 'storybook/test'

import {
	composite,
	contrast,
	luminance,
	resolveColor,
	type Rgb,
} from '../../../.storybook/contrast'
import type { Concert } from '../../entities/concert'
import { ConcertCard } from './concert-card'
import { MonthJump } from './month-jump'

/** A matched card: the festival spotlight, the brightest light on the timetable. */
const LIT: Concert = {
	id: 'ev-1',
	artistName: 'VAUNDY',
	artistId: 'artist-1',
	performers: [{ id: '', name: 'VAUNDY' }],
	venueName: 'Zepp DiverCity',
	locationLabel: '東京',
	date: new Date('2026-07-15T19:00:00+09:00'),
	startTime: '19:00',
	title: 'Summer Live 2026',
	sourceUrl: 'https://example.com',
	isFirstParty: false,
	hypeLevel: 'home',
	matched: true,
	artistHue: 60,
}

/**
 * The capsule over a lit card, as it passes over one while the fan scrolls:
 * the month-jump row sits on the card's bottom edge and the capsule hangs
 * above it. The highway's state attributes show both buttons.
 */
const render: Story['render'] = () =>
	defineAureliaStory({
		template: `
			<div style="position: relative; inline-size: 320px; padding: 16px">
				<concert-card event.bind="event" lane="home" readonly.bind="true"></concert-card>
				<div style="position: absolute; inset: 16px; display: grid; align-content: end">
					<div
						as-element="month-jump"
						class="[ month-jump ]"
						data-has-prev="true"
						data-has-next="true"
						data-none="false"
						data-moved="true"
						prev-month.bind="prev"
						next-month.bind="next"
					></div>
				</div>
			</div>
		`,
		props: {
			event: LIT,
			prev: new Date(2026, 5, 1),
			next: new Date(2026, 7, 1),
		},
		register: [ConcertCard, MonthJump],
	})

const meta = {
	title: 'TimetableGrid/MonthJump',
	component: MonthJump,
} satisfies Meta<typeof MonthJump>

export default meta
type Story = StoryObj<typeof meta>

const parts = (root: HTMLElement) => {
	const capsule = root.querySelector<HTMLElement>('.month-jump-capsule')
	const card = root.querySelector<HTMLElement>('.concert-card')
	const button = root.querySelector<HTMLElement>('.month-jump-button')
	if (!capsule || !card || !button) throw new Error('not rendered')
	return { capsule, card, button }
}

const rgb = (host: HTMLElement, color: string): Rgb =>
	composite(resolveColor(host, color))

/**
 * Translucent: the capsule's surface lets what is behind it through (black
 * and white behind it paint different colours) and it has a 1 px edge.
 */
export const MonthJumpTranslucent = {
	render,
	play: async ({ canvasElement }) => {
		const { capsule, button } = parts(canvasElement)
		const style = getComputedStyle(capsule)

		// @spec components/infrastructure/fan/web/route/timetable "A translucent capsule"
		const surface = style.backgroundColor
		await expect(composite('black', surface)).not.toEqual(
			composite('white', surface),
		)
		await expect(style.borderTopWidth).toBe('1px')
		await expect(style.borderTopStyle).toBe('solid')
		// The edge is light: brighter than the surface it rims.
		await expect(
			luminance(composite('black', style.borderTopColor)),
		).toBeGreaterThan(luminance(composite('black', surface)))
		// The buttons keep their 48 px targets.
		const box = button.getBoundingClientRect()
		await expect([box.width, box.height]).toEqual([48, 48])
	},
} satisfies Story

/**
 * Over a lit card: the card's colour shows through the capsule, and the icon
 * keeps at least 3:1 against the capsule over the brightest thing a card
 * puts under it: its neon border, the top of its spotlight beam (in every
 * hue an artist can have) and the artist's name, white, at the card's
 * bottom edge where the capsule floats.
 */
export const MonthJumpOverLitCard = {
	render,
	play: async ({ canvasElement }) => {
		const { capsule, card, button } = parts(canvasElement)
		const c = capsule.getBoundingClientRect()
		const k = card.getBoundingClientRect()
		// The capsule lies over the card.
		await expect(c.top).toBeGreaterThanOrEqual(k.top)
		await expect(c.bottom).toBeLessThanOrEqual(k.bottom)

		// @spec components/infrastructure/fan/web/route/timetable "Over a lit card"
		const surface = getComputedStyle(capsule).backgroundColor
		const icon = composite(getComputedStyle(button).color)
		const name = card.querySelector<HTMLElement>('.artist-name')
		if (!name) throw new Error('no artist name')
		const white = composite(getComputedStyle(name).color)
		await expect(
			contrast(icon, composite(`rgb(${white.join(' ')})`, surface)),
			'over the white artist name',
		).toBeGreaterThanOrEqual(3)
		for (let hue = 0; hue < 360; hue += 15) {
			card.style.setProperty('--artist-hue', String(hue))
			// The spotlight's colours, as concert-card-spotlight.css paints them:
			// the neon border, and the beam's top over the card's gradient.
			const border = getComputedStyle(card).borderTopColor
			const beam = composite(
				resolveColor(card, 'var(--artist-lit-fill-from)'),
				resolveColor(card, 'var(--artist-beam-top)'),
			)
			for (const glow of [composite(border), beam]) {
				const glowCss = `rgb(${glow.join(' ')})`
				const seen = composite(glowCss, surface)
				// The card's colour shows through.
				await expect(seen).not.toEqual(composite('black', surface))
				await expect(
					contrast(icon, seen),
					`hue ${hue}, glow ${glowCss}`,
				).toBeGreaterThanOrEqual(3)
			}
		}
		card.style.removeProperty('--artist-hue')
		await expect(rgb(card, 'var(--md-sys-color-on-surface)')).toEqual(icon)
	},
} satisfies Story

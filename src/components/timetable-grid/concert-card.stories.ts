import {
	defineAureliaStory,
	type Meta,
	type StoryObj,
} from '@aurelia/storybook'
import { expect, waitFor, within } from 'storybook/test'

import { resolveColor } from '../../../.storybook/contrast'
import {
	parkPointerAway,
	pressAndHold,
	releasePointer,
} from '../../../.storybook/gestures'
import {
	artistColor,
	type ArtistColorUse,
	artistHue,
} from '../../adapter/view/artist-colors'
import type { Concert, JourneyStatus, LaneType } from '../../entities/concert'
import { ConcertCard } from './concert-card'

/**
 * Build a synthetic timetable concert. The card renders purely from this object,
 * so stories need neither RPC nor auth — which is exactly what makes the matched
 * card's visual identity verifiable in isolation after the render-cost change
 * removed the dead `color-drift` custom-property animation.
 */
function makeEvent(overrides: Partial<Concert> = {}): Concert {
	const artistName = overrides.artistName ?? 'VAUNDY'
	return {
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
		matched: false,
		artistHue: artistHue(artistName),
		...overrides,
	}
}

// All stories drive the card through defineAureliaStory so it renders through a
// real template, the way the timetable mounts it.
function cardStory(event: Concert, lane: LaneType = 'home') {
	return defineAureliaStory({
		template: `<concert-card event.bind="event" lane.bind="lane"></concert-card>`,
		props: { event, lane },
		register: [ConcertCard],
	})
}

/** What the browser computes for these declarations, set on a probe in `host`. */
function paintedAs(
	host: HTMLElement,
	declarations: Partial<
		Record<'backgroundImage' | 'borderTopColor' | 'boxShadow', string>
	>,
): Record<'backgroundImage' | 'borderTopColor' | 'boxShadow', string> {
	const probe = document.createElement('span')
	Object.assign(probe.style, declarations)
	host.append(probe)
	const { backgroundImage, borderTopColor, boxShadow } = getComputedStyle(probe)
	const painted = { backgroundImage, borderTopColor, boxShadow }
	probe.remove()
	return painted
}

const meta = {
	title: 'TimetableGrid/ConcertCard',
	component: ConcertCard,
	argTypes: {
		lane: {
			control: 'select',
			options: ['home', 'nearby', 'away'],
			description:
				'Proximity lane; drives padding/radius and label visibility.',
		},
	},
} satisfies Meta<typeof ConcertCard>

export default meta
type Story = StoryObj<typeof meta>

/** Baseline: an unmatched card — vivid diagonal gradient, no spotlight. */
export const Unmatched = {
	render: () => cardStory(makeEvent({ matched: false }), 'nearby'),
	play: async ({ canvasElement }) => {
		const article = canvasElement.querySelector<HTMLElement>('.concert-card')
		if (!article) throw new Error('concert-card not rendered')
		await expect(article.hasAttribute('data-matched')).toBe(false)
		const style = getComputedStyle(article)

		// @spec components/infrastructure/fan/web/global/timetable-grid "Unmatched card shows the artist's color without light"
		// The artist's diagonal gradient behind a faint 1px border …
		await expect(style.backgroundImage).toContain('linear-gradient')
		await expect(style.borderTopWidth).toBe('1px')
		await expect(style.borderTopColor).toBe(
			resolveColor(article, 'var(--md-sys-color-outline-variant)'),
		)
		// … a fine grain at 8% opacity over it …
		const grain = getComputedStyle(article, '::after')
		await expect(grain.backgroundImage).toContain('url(')
		await expect(grain.opacity).toBe('0.08')
		// … and no light: no glow, no beam, no glowing name.
		await expect(style.boxShadow).toBe('none')
		await expect(getComputedStyle(article, '::before').maskImage).toBe('none')
		const name = article.querySelector<HTMLElement>('.artist-name')
		if (!name) throw new Error('artist name not rendered')
		// (the halo is the only shadow on the name: 0.08em, 0.08em, 0.4em)
		const probe = document.createElement('span')
		probe.style.fontSize = getComputedStyle(name).fontSize
		probe.style.textShadow = 'var(--artist-halo-shadow)'
		article.append(probe)
		await expect(getComputedStyle(name).textShadow).toBe(
			getComputedStyle(probe).textShadow,
		)
		probe.remove()

		// @spec components/infrastructure/fan/web/global/timetable-grid "Card treatments hold still"
		await expect(style.animationName).toBe('none')
		await expect(grain.animationName).toBe('none')

		// @spec components/infrastructure/fan/web/global/timetable-grid "Dynamic artist name font sizing"
		{
			const name = canvasElement.querySelector<HTMLElement>('.artist-name')
			if (!name) throw new Error('no artist name')
			const host = name.closest<HTMLElement>('concert-card')?.parentElement
			if (!host) throw new Error('no container for the card')
			// A lane as narrow as a phone's, one between the limits, and a wide one.
			host.style.containerType = 'inline-size'
			for (const [lane, size] of [
				[112, '14px'],
				[300, '24px'],
				[800, '32px'],
			] as const) {
				host.style.inlineSize = `${lane}px`
				await expect(getComputedStyle(name).fontSize).toBe(size)
			}
			host.style.containerType = ''
			host.style.inlineSize = ''
			await expect(getComputedStyle(name).overflowWrap).toBe('break-word')
		}
		// @spec components/infrastructure/fan/web/global/timetable-grid "Artist name centered on the card"
		// The name is text, centered across the card, and no logo image is shown.
		await expect(name.textContent?.trim()).toBe('VAUNDY')
		await expect(article.querySelector('img')).toBeNull()
		const card = article.getBoundingClientRect()
		const box = name.getBoundingClientRect()
		await expect(
			Math.abs(box.left - card.left - (card.right - box.right)),
		).toBeLessThanOrEqual(1)

		// @spec components/infrastructure/fan/web/global/timetable-grid "Unmatched card name at full visibility"
		const nameStyle = getComputedStyle(name)
		await expect(nameStyle.opacity).toBe('1')
		await expect(nameStyle.filter).not.toMatch(/grayscale|brightness/)

		// @spec components/infrastructure/fan/web/global/timetable-grid "Text fallback versus location label"
		const label = article.querySelector<HTMLElement>('.location-label')
		if (!label) throw new Error('location label not rendered')
		await expect(Number.parseFloat(nameStyle.fontSize)).toBeGreaterThan(
			Number.parseFloat(getComputedStyle(label).fontSize),
		)
	},
} satisfies Story

/**
 * Matched (hype-matched) card — the festival spotlight treatment. This story is
 * the regression guard for the render-cost change: it asserts the neon identity
 * (border + multi-layer box-shadow + gradient) is fully intact while proving the
 * removed `color-drift` per-frame custom-property animation is gone.
 */
export const Matched = {
	render: () => cardStory(makeEvent({ matched: true }), 'home'),
	play: async ({ canvasElement }) => {
		const article = canvasElement.querySelector<HTMLElement>('.concert-card')
		if (!article) throw new Error('concert-card not rendered')
		const style = getComputedStyle(article)

		// @spec components/infrastructure/fan/web/global/design-tokens "Matched card's colours"
		// Fill, border, glow and beam, against the colour table at this hue; the
		// laser beam takes the card's (timetable-grid BeamsInEveryLane).
		const hue = artistHue('VAUNDY')
		const lit = (use: ArtistColorUse) => artistColor(use, hue)
		const expected = paintedAs(article, {
			backgroundImage: `linear-gradient(135deg, ${lit('lit-fill-from')} 0%, ${lit('lit-fill-to')} 100%)`,
			borderTopColor: lit('lit-bright'),
			boxShadow: [
				`0 -8px 20px ${lit('lit-glow')}`,
				`0 -4px 40px ${lit('lit-spill')}`,
				`0 0 15px ${lit('lit-glow')}`,
				`0 0 40px ${lit('lit-spill')}`,
				`0 0 80px ${lit('lit-spill')}`,
				`inset 0 4px 30px ${lit('lit-mid')}`,
			].join(', '),
		})
		await expect(style.backgroundImage).toBe(expected.backgroundImage)
		await expect(style.borderTopColor).toBe(expected.borderTopColor)
		await expect(style.boxShadow).toBe(expected.boxShadow)
		await expect(getComputedStyle(article, '::after').backgroundImage).toBe(
			paintedAs(article, {
				backgroundImage: `linear-gradient(to bottom, ${lit('beam-top')} 0%, ${lit('beam-mid')} 30%, transparent 70%)`,
			}).backgroundImage,
		)

		// @spec components/infrastructure/fan/web/global/timetable-grid "Matched card is lit like a stage"
		// Matched marker + neon identity intact.
		await expect(article.hasAttribute('data-matched')).toBe(true)
		await expect(style.backgroundImage).toContain('linear-gradient')
		await expect(style.borderTopWidth).toBe('2px')
		await expect(style.boxShadow).not.toBe('none')
		await expect(style.boxShadow).toContain('inset')
		// @spec components/infrastructure/fan/web/global/timetable-grid "Matched card glow is visually subdued"
		// No layer of the glow around the card is stronger than 50% alpha.
		const around = style.boxShadow
			.split(/,(?![^()]*\))/)
			.filter((layer) => !layer.includes('inset'))
		await expect(around.length).toBeGreaterThan(0)
		for (const layer of around) {
			const alpha = Number(layer.match(/\/ ([\d.]+)\)/)?.[1] ?? 1)
			await expect(alpha).toBeLessThanOrEqual(0.5)
		}

		// @spec components/infrastructure/fan/web/global/timetable-grid "Matched card has a light beam from above"
		// A narrow cone anchored at the centre of the top edge, fading downward.
		const beam = getComputedStyle(article, '::after')
		await expect(beam.backgroundImage).toContain('linear-gradient')
		await expect(beam.maskImage).toContain('radial-gradient')
		await expect(beam.maskImage).toContain('at 50% 0%')

		// @spec components/infrastructure/fan/web/global/timetable-grid "Matched card artist name glows"
		const name = article.querySelector<HTMLElement>('.artist-name')
		if (!name) throw new Error('artist name not rendered')
		await expect(getComputedStyle(name).textShadow).not.toBe('none')

		// The color identity source (--artist-hue, handed to CSS from the
		// concert's precomputed hue) is present …
		await expect(style.getPropertyValue('--artist-hue').trim()).not.toBe('')
		// … while the dead derived var removed by this change is absent.
		await expect(style.getPropertyValue('--artist-color').trim()).toBe('')

		// @spec components/infrastructure/fan/web/route/timetable "Idle timetable does no continuous rendering work"
		// @spec components/infrastructure/fan/web/global/timetable-grid "Card treatments hold still"
		// A card runs no animation at all, so an idle card never schedules
		// per-frame style recalculation. (The removed `color-drift` animation did.)
		await expect(style.animationName).toBe('none')
		await expect(beam.animationName).toBe('none')
		await expect(getComputedStyle(name).animationName).toBe('none')
	},
} satisfies Story

/** The card fill of the artist whose hue is 40. */
export const CardFillOfOneHue = {
	render: () =>
		cardStory(makeEvent({ matched: false, artistHue: 40 }), 'nearby'),
	play: async ({ canvasElement }) => {
		const article = canvasElement.querySelector<HTMLElement>('.concert-card')
		if (!article) throw new Error('concert-card not rendered')

		// @spec components/infrastructure/fan/web/global/design-tokens "Card fill of one hue"
		// 135deg is the diagonal, from the top left to the bottom right.
		await expect(getComputedStyle(article).backgroundImage).toBe(
			paintedAs(article, {
				backgroundImage:
					'linear-gradient(135deg, oklch(80% 0.26 40) 0%, oklch(74% 0.26 80) 100%)',
			}).backgroundImage,
		)
	},
} satisfies Story

/** Matched card with a ticket-journey status badge (e.g. applied). */
export const MatchedWithJourneyBadge = {
	render: () =>
		cardStory(
			makeEvent({ matched: true, journeyStatus: 'applied' as JourneyStatus }),
			'home',
		),
	play: async ({ canvasElement }) => {
		const canvas = within(canvasElement)
		await expect(canvas.getByTestId('journey-badge')).toBeInTheDocument()
	},
} satisfies Story

/** Card of a tracked concert: the Tracking badge is the bell. */
export const TrackingJourneyBadge = {
	render: () =>
		cardStory(
			makeEvent({ matched: true, journeyStatus: 'tracking' as JourneyStatus }),
			'home',
		),
	play: async ({ canvasElement }) => {
		const canvas = within(canvasElement)
		// @spec components/infrastructure/fan/web/route/timetable "The same status on every surface"
		// @spec components/infrastructure/fan/web/route/timetable "An icon alone is named"
		const badge = canvas.getByRole('img', { name: '追跡中' })
		await expect(badge).toHaveTextContent('🔔')
	},
} satisfies Story

/** First-party card the fan has bought tickets for: the purchased badge. */
export const FirstPartyPurchased = {
	render: () =>
		cardStory(
			makeEvent({
				matched: true,
				isFirstParty: true,
				purchasedTicketCount: 2,
				// A journey on a first-party concert is not shown.
				journeyStatus: 'applied' as JourneyStatus,
			}),
			'home',
		),
	play: async ({ canvasElement }) => {
		const canvas = within(canvasElement)
		await expect(canvas.getByTestId('purchased-badge')).toBeInTheDocument()
		await expect(canvas.queryByTestId('journey-badge')).toBeNull()
	},
} satisfies Story

/**
 * A real press on a card: the shared state layer rises to 10 % over it, and
 * nothing scales or changes shape; the layout box, which the pointer
 * hit-tests against, stays at least 48 px and does not move. Released, the
 * layer goes. Tagged `reduced-motion`: under reduced motion the layer has no
 * transition time and is there at the first read.
 */
export const Pressed = {
	tags: ['reduced-motion'],
	render: () => cardStory(makeEvent({ matched: true }), 'home'),
	play: async ({ canvasElement, globals }) => {
		const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches
		if (import.meta.env.MODE === 'test') {
			await expect(reduce).toBe(globals.reducedMotion)
		}
		const card = canvasElement.querySelector<HTMLElement>('[data-live-card]')
		if (!card) throw new Error('card not rendered')
		const layer = () =>
			Number.parseFloat(getComputedStyle(card, '::before').opacity)
		const radius = () => getComputedStyle(card).borderTopLeftRadius
		const layoutSize = () => ({ w: card.offsetWidth, h: card.offsetHeight })
		const rest = layoutSize()
		const restRadius = radius()

		// @spec components/infrastructure/fan/web/global/app-shell "Hit target is preserved during the shape change"
		await expect(Math.min(rest.w, rest.h)).toBeGreaterThanOrEqual(48)
		await expect(layer()).toBe(0)
		if (!(await pressAndHold('[data-live-card]'))) return
		try {
			// @spec components/infrastructure/fan/web/global/app-shell "Pressing a control shows the state layer and shape change"
			// @spec components/infrastructure/fan/web/global/app-shell "Reduced motion still acknowledges"
			if (reduce) {
				// No animation to wait for: the state layer is there on the first read.
				await expect(
					getComputedStyle(card, '::before').transitionDuration,
				).toBe('0s')
				await expect(layer()).toBeGreaterThan(0)
			}
			await waitFor(() => expect(layer()).toBeCloseTo(0.1, 5))
			// Material 3 scales no pressed card, and a card keeps its shape.
			await expect(getComputedStyle(card).transform).toBe('none')
			await expect(radius()).toBe(restRadius)
			await expect(layoutSize()).toEqual(rest)
		} finally {
			await releasePointer()
			await parkPointerAway()
		}
		await waitFor(() => expect(layer()).toBe(0))
	},
} satisfies Story

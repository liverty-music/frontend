import {
	defineAureliaStory,
	type Meta,
	type StoryObj,
} from '@aurelia/storybook'
import { expect, userEvent, waitFor, within } from 'storybook/test'

import { transitionsEnded } from '../../../.storybook/transitions-ended'
import { SwapTile, type SwapView } from './swap-tile'

const meta = {
	title: 'Components/SwapTile',
	component: SwapTile,
	argTypes: {
		view: {
			control: { type: 'inline-radio' },
			options: ['artists', 'concerts', 'list', 'tier'],
			description:
				'The view on screen; its glyph is drawn large, the other one as the corner badge.',
		},
	},
	args: { view: 'artists' },
} satisfies Meta<typeof SwapTile>

export default meta
type Story = StoryObj<typeof meta>

const NEXT: Record<SwapView, SwapView> = {
	artists: 'concerts',
	concerts: 'artists',
	list: 'tier',
	tier: 'list',
}

/** Each view's accessible name: the view a tap leads to. */
const LABELS: Record<SwapView, string> = {
	artists: 'discovery.swap.toConcerts',
	concerts: 'discovery.swap.toArtists',
	list: 'myArtists.swap.toTier',
	tier: 'myArtists.swap.toList',
}

/** A host that owns the view, as Discovery does, so a tap switches it. */
const render: Story['render'] = (args) =>
	defineAureliaStory({
		template:
			'<swap-tile view.bind="view" label-key.bind="LABELS[view]" on-swap.bind="() => toggle()"></swap-tile>',
		props: {
			view: args.view,
			LABELS,
			toggle(this: { view: SwapView }) {
				this.view = NEXT[this.view]
			},
		},
		register: [SwapTile],
	})

function parts(canvasElement: HTMLElement) {
	const icon = canvasElement.querySelector<SVGSVGElement>('.swap-icon')
	const artists = canvasElement.querySelector<SVGGElement>(
		'[data-testid="swap-glyph-artists"]',
	)
	const nearby = canvasElement.querySelector<SVGGElement>(
		'[data-testid="swap-glyph-concerts"]',
	)
	const badge = canvasElement.querySelector<SVGCircleElement>('.swap-badge')
	if (!icon || !artists || !nearby || !badge) throw new Error('icon parts')
	return { icon, artists, nearby, badge }
}

/**
 * Which glyph is large over the arrows and which sits on the corner badge:
 * the large one is wider, and the small one's centre is on the badge.
 */
function slots(canvasElement: HTMLElement) {
	const { artists, nearby, badge } = parts(canvasElement)
	const centre = (r: DOMRect) => ({
		x: r.x + r.width / 2,
		y: r.y + r.height / 2,
	})
	const a = artists.getBoundingClientRect()
	const n = nearby.getBoundingClientRect()
	const b = badge.getBoundingClientRect()
	const [large, small, smallRect] =
		a.width > n.width
			? (['artists', 'concerts', n] as const)
			: (['concerts', 'artists', a] as const)
	const s = centre(smallRect)
	const onBadge =
		s.x >= b.left && s.x <= b.right && s.y >= b.top && s.y <= b.bottom
	return { large, small, onBadge }
}

/** Lets the swap motion finish (instant under reduced motion). */
async function settled(canvasElement: HTMLElement, large: SwapView) {
	await waitFor(() => expect(slots(canvasElement).large).toBe(large), {
		timeout: 10_000,
	})
	await transitionsEnded(canvasElement)
}

/** On the artist bubbles: the bubbles large, the ticket on the badge. */
export const Artists = {
	render,
	args: { view: 'artists' },
	play: async ({ canvasElement }) => {
		await settled(canvasElement, 'artists')
		await expect(slots(canvasElement)).toEqual({
			large: 'artists',
			small: 'concerts',
			onBadge: true,
		})
		await expect(
			within(canvasElement).getByRole('button', { name: 'ライブ' }),
		).toBeVisible()
	},
} satisfies Story

/** On the Concerts view: the ticket large, the bubbles on the badge. */
export const Concerts = {
	render,
	args: { view: 'concerts' },
	play: async ({ canvasElement }) => {
		await settled(canvasElement, 'concerts')
		await expect(slots(canvasElement)).toEqual({
			large: 'concerts',
			small: 'artists',
			onBadge: true,
		})
		await expect(
			within(canvasElement).getByRole('button', { name: 'アーティスト' }),
		).toBeVisible()
	},
} satisfies Story

/**
 * A tap switches the view and back. The glyphs trade places and the arrows
 * keep turning the same way (the half turns add up). Under reduced motion
 * the icon changes at once, without any transition or animation.
 */
export const Swapping = {
	tags: ['reduced-motion'],
	render,
	args: { view: 'artists' },
	play: async ({ canvasElement }) => {
		const canvas = within(canvasElement)
		const { icon } = parts(canvasElement)

		// @spec components/infrastructure/fan/web/route/discovery "Switching to the Concerts view"
		await userEvent.click(canvas.getByRole('button', { name: 'ライブ' }))
		await settled(canvasElement, 'concerts')
		await expect(slots(canvasElement)).toEqual({
			large: 'concerts',
			small: 'artists',
			onBadge: true,
		})
		await expect(
			canvas.getByRole('button', { name: 'アーティスト' }),
		).toBeVisible()
		await expect(icon.style.getPropertyValue('--ring-turn')).toBe('1')

		// @spec components/infrastructure/fan/web/route/discovery "Switching back to the artist bubbles"
		await userEvent.click(canvas.getByRole('button', { name: 'アーティスト' }))
		await settled(canvasElement, 'artists')
		await expect(slots(canvasElement)).toEqual({
			large: 'artists',
			small: 'concerts',
			onBadge: true,
		})
		await expect(canvas.getByRole('button', { name: 'ライブ' })).toBeVisible()
		// Two half turns, not one forward and one back.
		await expect(icon.style.getPropertyValue('--ring-turn')).toBe('2')

		// @spec components/infrastructure/fan/web/route/discovery "Reduced motion"
		const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
		const ring = canvasElement.querySelector('.swap-ring')
		const glyph = canvasElement.querySelector('.swap-glyph')
		const sparkle = canvasElement.querySelector('.swap-sparkle')
		if (!ring || !glyph || !sparkle) throw new Error('icon parts')
		for (const el of [ring, glyph]) {
			const { transitionProperty, transitionDuration } = getComputedStyle(el)
			const moves = transitionProperty !== 'none' && transitionDuration !== '0s'
			await expect(moves).toBe(!reduced)
		}
		await expect(getComputedStyle(sparkle).animationName).toBe(
			reduced ? 'none' : 'swap-twinkle',
		)
		// The sparkles are HTML over the icon, so the compositor animates them.
		await expect(sparkle.closest('svg')).toBeNull()
	},
} satisfies Story

/**
 * My Artists' two views: the list's three lines and the Tier view's three bars
 * of falling length trade the large slot and the badge; Discovery's glyphs and
 * sparkles are not drawn.
 */
export const ListAndTier = {
	render,
	args: { view: 'list' },
	play: async ({ canvasElement }) => {
		const canvas = within(canvasElement)
		const glyph = (name: string) =>
			canvasElement.querySelector(
				`[data-testid="swap-glyph-${name}"]`,
			) as SVGGElement
		const width = (name: string) => glyph(name).getBoundingClientRect().width
		const opacity = (el: Element) => getComputedStyle(el).opacity

		await transitionsEnded(canvasElement)
		await expect(width('list')).toBeGreaterThan(width('tier'))
		await expect(opacity(glyph('artists'))).toBe('0')
		await expect(
			opacity(canvasElement.querySelector('swap-sparkles') as Element),
		).toBe('0')

		await userEvent.click(canvas.getByRole('button', { name: 'Tier 表' }))
		await waitFor(() => expect(width('tier')).toBeGreaterThan(width('list')))
		await expect(canvas.getByRole('button', { name: 'リスト' })).toBeVisible()
	},
} satisfies Story

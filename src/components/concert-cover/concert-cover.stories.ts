import {
	defineAureliaStory,
	type Meta,
	type StoryObj,
} from '@aurelia/storybook'
import { expect, userEvent, waitFor, within } from 'storybook/test'

import { ConcertCover } from './concert-cover'

const meta = {
	title: 'Components/ConcertCover',
	component: ConcertCover,
	argTypes: {
		url: {
			control: 'text',
			description: "The cover image's URL; empty shows the placeholder.",
		},
	},
	args: { url: '' },
} satisfies Meta<typeof ConcertCover>

export default meta
type Story = StoryObj<typeof meta>

// A 360px column: the narrowest supported phone.
const render: Story['render'] = (args) =>
	defineAureliaStory({
		template:
			'<div style="inline-size: 360px"><concert-cover url.bind="url"></concert-cover></div>',
		props: args,
		register: [ConcertCover],
	})

// A flat 16:9 image, inline so the story needs no network.
const IMAGE = `data:image/svg+xml,${encodeURIComponent(
	'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 9"><rect width="16" height="9" fill="#345"/></svg>',
)}`

/** The event's own image fills the 16:9 frame. */
export const WithImage = {
	render,
	args: { url: IMAGE },
	play: async ({ canvasElement }) => {
		const canvas = within(canvasElement)
		await expect(canvas.getByTestId('concert-cover')).toHaveAttribute(
			'src',
			IMAGE,
		)
		await expect(canvas.queryByTestId('concert-cover-placeholder')).toBeNull()
	},
} satisfies Story

/** No image: the brand placeholder with a music note. */
export const Placeholder = {
	render,
	args: { url: '' },
	play: async ({ canvasElement }) => {
		const canvas = within(canvasElement)
		await expect(canvas.getByTestId('concert-cover-placeholder')).toBeVisible()
		await expect(canvas.queryByTestId('concert-cover')).toBeNull()
	},
} satisfies Story

const cover = (root: HTMLElement) =>
	root.querySelector('.concert-cover') as HTMLElement

/** The cover's image, once it has been decoded. */
const loaded = (root: HTMLElement) =>
	waitFor(() => {
		const img = within(root).getByTestId('concert-cover')
		if (img.dataset.state !== 'loaded') throw new Error('not decoded yet')
		return img
	})

/**
 * The box has its final size and shows the skeleton while the image loads; the
 * image fades in over it once decoded, and nothing below moves.
 */
export const ImageFadesIn = {
	render: (args) =>
		defineAureliaStory({
			template: `<div style="inline-size: 360px">
				<concert-cover url.bind="url"></concert-cover>
				<p data-testid="below">Below the cover</p>
				<button type="button" data-testid="load" click.trigger="url = image">Load</button>
			</div>`,
			props: { ...args, image: IMAGE },
			register: [ConcertCover],
		}),
	args: { url: '' },
	play: async ({ canvasElement }) => {
		// @spec components/infrastructure/fan/web/global/ui-primitives "Concert page cover arrives"
		const canvas = within(canvasElement)
		const below = canvas.getByTestId('below')
		const height = cover(canvasElement).getBoundingClientRect().height
		const belowTop = below.getBoundingClientRect().top
		await userEvent.click(canvas.getByTestId('load'))
		const img = await loaded(canvasElement)
		await expect(cover(canvasElement)).toHaveClass('skeleton')
		await waitFor(() => expect(getComputedStyle(img).opacity).toBe('1'))
		await expect(cover(canvasElement).getBoundingClientRect().height).toBe(
			height,
		)
		await expect(below.getBoundingClientRect().top).toBe(belowTop)
		await expect(getComputedStyle(img).transitionDuration).toBe('0.3s')
	},
} satisfies Story

/** The image cannot be loaded: the page's layout without a cover, no skeleton. */
export const Broken = {
	render,
	args: { url: 'data:image/png;base64,AAAA' },
	play: async ({ canvasElement }) => {
		// @spec components/infrastructure/fan/web/global/ui-primitives "Broken cover"
		const canvas = within(canvasElement)
		await waitFor(() =>
			expect(canvas.getByTestId('concert-cover-placeholder')).toBeVisible(),
		)
		await expect(canvas.queryByTestId('concert-cover')).toBeNull()
		await expect(cover(canvasElement)).not.toHaveClass('skeleton')
	},
} satisfies Story

/** Under reduced motion the skeleton is still and the image fades within 100 ms. */
export const MotionFollowsSystemPreference = {
	tags: ['reduced-motion'],
	render,
	args: { url: IMAGE },
	play: async ({ canvasElement }) => {
		// @spec components/infrastructure/fan/web/global/ui-primitives "Reduced motion"
		const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches
		const img = await loaded(canvasElement)
		const seconds = Number.parseFloat(getComputedStyle(img).transitionDuration)
		if (reduce) await expect(seconds).toBeLessThanOrEqual(0.1)
		else await expect(seconds).toBeGreaterThan(0.1)
		// The skeleton as it is while the image loads: a loaded one stops it too.
		img.dataset.state = 'loading'
		await expect(getComputedStyle(cover(canvasElement)).animationName).toBe(
			reduce ? 'none' : 'skeleton-shimmer',
		)
	},
} satisfies Story

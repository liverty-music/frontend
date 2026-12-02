import {
	defineAureliaStory,
	type Meta,
	type StoryObj,
} from '@aurelia/storybook'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import { ConcertSheetHero } from './concert-sheet-hero'

const meta = {
	title: 'Components/ConcertSheetHero',
	component: ConcertSheetHero,
	argTypes: {
		src: {
			control: 'text',
			description: 'The image address; empty shows the skeleton.',
		},
	},
	args: { src: '' },
} satisfies Meta<typeof ConcertSheetHero>

export default meta
type Story = StoryObj<typeof meta>

// A flat 16:9 image, inline so the stories need no network.
const IMAGE = `data:image/svg+xml,${encodeURIComponent(
	'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 9"><rect width="16" height="9" fill="#345"/></svg>',
)}`

/** Records each `hero-failed` the hero sends to its parent. */
const heroFailed = fn()

// Bytes that are not an image: the browser fires `error`.
const BROKEN = 'data:image/png;base64,AAAA'

/**
 * The hero inside a 390px column (a phone) with a block of text below it, so a
 * story can see whether anything below moves when the image arrives.
 */
const render: Story['render'] = (args) =>
	defineAureliaStory({
		template: `<div style="inline-size: 390px; padding-inline: var(--space-m); box-sizing: border-box; background: var(--md-sys-color-surface-container)">
			<div as-element="concert-sheet-hero" class="sheet-hero" role="presentation" data-testid="hero" src.bind="src" hero-failed.trigger="onFailed()"></div>
			<p data-testid="below">Below the hero</p>
			<button type="button" data-testid="load" click.trigger="src = image">Load</button>
		</div>`,
		props: { ...args, image: IMAGE, onFailed: heroFailed },
		register: [ConcertSheetHero],
	})

const hero = (canvasElement: HTMLElement) =>
	within(canvasElement).getByTestId('hero')

/** Until the image has loaded, the box has its final size and shows the skeleton. */
export const Loading = {
	render,
	args: { src: '' },
	play: async ({ canvasElement }) => {
		// @spec components/infrastructure/fan/web/global/concert-sheet "Skeleton while the image loads"
		const box = hero(canvasElement)
		const below = within(canvasElement).getByTestId('below')
		await expect(box).toHaveAttribute('data-state', 'loading')
		await expect(box).toHaveClass('skeleton')
		// The skeleton's shimmer image must not be reset by the hero's own styles.
		await expect(getComputedStyle(box).backgroundImage).toContain(
			'linear-gradient',
		)
		await expect(canvasElement.querySelector('img')).toBeNull()
		const height = box.getBoundingClientRect().height
		await expect(height).toBeGreaterThan(0)
		await expect(
			Math.round((height / box.getBoundingClientRect().width) * 16),
		).toBe(9)
		const belowTop = below.getBoundingClientRect().top

		// Loading the image changes neither the box nor what sits below it.
		await userEvent.click(within(canvasElement).getByTestId('load'))
		await waitFor(() => expect(box).toHaveAttribute('data-state', 'loaded'))
		await expect(box.getBoundingClientRect().height).toBe(height)
		await expect(below.getBoundingClientRect().top).toBe(belowTop)
	},
} satisfies Story

/** The image has loaded and been decoded: it is opaque and the skeleton has ended. */
export const Loaded = {
	render,
	args: { src: IMAGE },
	play: async ({ canvasElement }) => {
		const box = hero(canvasElement)
		await waitFor(() => expect(box).toHaveAttribute('data-state', 'loaded'))
		await expect(box).not.toHaveClass('skeleton')
		const img = canvasElement.querySelector('img') as HTMLImageElement
		await expect(img).toHaveAttribute('data-loaded', 'true')
		await waitFor(() => expect(getComputedStyle(img).opacity).toBe('1'))
	},
} satisfies Story

/** Press Load: the image goes from transparent to opaque through intermediate opacities. */
export const FadesIn = {
	render,
	args: { src: '' },
	play: async ({ canvasElement }) => {
		// @spec components/infrastructure/fan/web/global/concert-sheet "Image fades in after decoding"
		const box = hero(canvasElement)
		// Sample from the moment the image is inserted (a microtask, before its
		// load event), so its transparent start is computed and no part of the
		// fade is missed, and then once per frame.
		const seen: number[] = []
		let sampling = true
		const sample = () => {
			const img = canvasElement.querySelector('img')
			if (img) seen.push(Number(getComputedStyle(img).opacity))
		}
		const observer = new MutationObserver(sample)
		observer.observe(box, { childList: true, subtree: true })
		const tick = () => {
			sample()
			if (sampling) requestAnimationFrame(tick)
		}
		requestAnimationFrame(tick)
		await userEvent.click(within(canvasElement).getByTestId('load'))
		await waitFor(() => expect(box).toHaveAttribute('data-state', 'loaded'))
		await waitFor(() => expect(seen.at(-1)).toBe(1), { timeout: 2000 })
		sampling = false
		observer.disconnect()
		await expect(seen[0]).toBe(0)
		await expect(box).not.toHaveClass('skeleton')
		await expect(seen.some((o) => o > 0.05 && o < 0.95)).toBe(true)
	},
} satisfies Story

/** The image cannot be loaded: the hero is removed and no skeleton stays. */
export const Failed = {
	render,
	args: { src: BROKEN },
	play: async ({ canvasElement }) => {
		// @spec components/infrastructure/fan/web/global/concert-sheet "Image cannot be loaded"
		const box = hero(canvasElement)
		await waitFor(() => expect(box).toHaveAttribute('data-state', 'failed'))
		await expect(getComputedStyle(box).display).toBe('none')
		await expect(box).not.toHaveClass('skeleton')
		// The parent is told, so it can drop the hero from its content.
		await expect(heroFailed).toHaveBeenCalled()
	},
	// The removed hero is the point of the story.
	parameters: { fitsScreen: { disable: 'the hero is removed on purpose' } },
} satisfies Story

/**
 * Reads `matchMedia` and asserts the motion that matches: the skeleton is
 * still and the image fades in within 100 ms under reduced motion, and the
 * skeleton shimmers and the fade takes the full duration otherwise.
 */
export const MotionFollowsSystemPreference = {
	tags: ['reduced-motion'],
	render,
	args: { src: '' },
	play: async ({ canvasElement, globals }) => {
		// @spec components/infrastructure/fan/web/global/concert-sheet "Reduced motion"
		const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches
		if (import.meta.env.MODE === 'test') {
			await expect(typeof globals.reducedMotion).toBe('boolean')
			await expect(reduce).toBe(globals.reducedMotion)
		}
		const box = hero(canvasElement)
		await expect(getComputedStyle(box).animationName).toBe(
			reduce ? 'none' : 'skeleton-shimmer',
		)

		await userEvent.click(within(canvasElement).getByTestId('load'))
		const img = canvasElement.querySelector('img') as HTMLImageElement
		const seconds = Number.parseFloat(getComputedStyle(img).transitionDuration)
		if (reduce) await expect(seconds).toBeLessThanOrEqual(0.1)
		else await expect(seconds).toBeGreaterThan(0.1)
	},
} satisfies Story

/** One flat 16:9 image of the given width label, inline so the story needs no network. */
const sized = (label: number) =>
	`data:image/svg+xml,${encodeURIComponent(
		`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 9"><rect width="16" height="9" fill="#345"/><text x="1" y="5" font-size="2" fill="#fff">${label}</text></svg>`,
	)}`

const WIDTHS = [640, 960, 1280, 1920]

/**
 * The hero with the four widths of an artist's hero, as the concert sheet gives
 * them: `src` is the narrowest, `srcset` offers every width, and the image says
 * it is shown at the full width of the screen (`sizes="100vw"`), so the browser
 * picks the narrowest width that covers the screen in device pixels.
 */
export const SrcsetHero = {
	render: (args) =>
		defineAureliaStory({
			template: `<div style="inline-size: 390px; padding-inline: var(--space-m); box-sizing: border-box; background: var(--md-sys-color-surface-container)">
				<div as-element="concert-sheet-hero" class="sheet-hero" role="presentation" data-testid="hero" src.bind="src" srcset.bind="srcset"></div>
			</div>`,
			props: {
				...args,
				src: sized(WIDTHS[0]),
				srcset: WIDTHS.map((w) => `${sized(w)} ${w}w`).join(', '),
			},
			register: [ConcertSheetHero],
		}),
	args: { src: '' },
	play: async ({ canvasElement }) => {
		// @spec components/infrastructure/fan/web/global/concert-sheet "Artist has a hero"
		const box = hero(canvasElement)
		await waitFor(() => expect(box).toHaveAttribute('data-state', 'loaded'))
		const img = canvasElement.querySelector('img') as HTMLImageElement
		await expect(img).toHaveAttribute('sizes', '100vw')
		await expect(img.getAttribute('srcset')?.split(', ')).toHaveLength(4)
		// The box is 16:9 and the image covers it.
		await expect(getComputedStyle(img).objectFit).toBe('cover')
		await expect(
			Math.round(
				(box.getBoundingClientRect().height /
					box.getBoundingClientRect().width) *
					16,
			),
		).toBe(9)
		// The browser chose one of the offered widths, not something else.
		await expect(WIDTHS.map((w) => sized(w)).includes(img.currentSrc)).toBe(
			true,
		)
	},
} satisfies Story

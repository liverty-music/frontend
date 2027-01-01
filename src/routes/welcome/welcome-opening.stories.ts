import {
	defineAureliaStory,
	type Meta,
	type StoryObj,
} from '@aurelia/storybook'
import { Registration } from 'aurelia'
import { expect, userEvent, waitFor, within } from 'storybook/test'

import { withSafeArea } from '../../../.storybook/gestures'
import { expectTargets } from '../../../.storybook/target-size'
import { atSize } from '../../../.storybook/viewport'
import type { OpeningFilm } from './opening/opening-film'
import { IOpeningPlayerLoader } from './opening/opening-player-loader'
import { allowSoftwareWebgl } from './opening/software-webgl.fixture'
import {
	standInEndlessFilm,
	standInFilm,
	standInLateFilm,
} from './opening/stand-in-player.fixture'
import { WelcomeOpening } from './welcome-opening'

// `FromTheTapToTheName` and `ReducedMotion` draw the real pictures. What they
// show is checked in opening/*.browser.spec.ts; the stories check what stands
// around them, on a small screen, because WebGL runs in software in CI.

const meta = {
	title: 'Routes/Welcome/Opening',
	component: WelcomeOpening,
	beforeEach: allowSoftwareWebgl,
	globals: { viewport: { value: 'mobile1', isRotated: false } },
} satisfies Meta<typeof WelcomeOpening>

export default meta
type Story = StoryObj<typeof meta>

const noFilm = Registration.instance(IOpeningPlayerLoader, {
	start: async () => {
		throw new Error('WebGL2 is unavailable')
	},
})

const story = (
	items: ReturnType<typeof Registration.instance>[] = [],
	film: OpeningFilm = 'beam',
) =>
	defineAureliaStory({
		template: `<welcome-opening film="${film}"></welcome-opening>`,
		register: [WelcomeOpening],
		items,
	})

const openingOf = (canvasElement: HTMLElement): HTMLElement => {
	const opening = canvasElement.querySelector<HTMLElement>('welcome-opening')
	if (!opening) throw new Error('opening not rendered')
	return opening
}

const drawn = (opening: HTMLElement) =>
	waitFor(() => expect(opening).toHaveAttribute('data-drawn', 'true'), {
		timeout: 30_000,
	})

const complete = (canvasElement: HTMLElement) =>
	within(canvasElement).findByTestId(
		'welcome-opening-on',
		{},
		{ timeout: 40_000 },
	)

const tapIn = (canvasElement: HTMLElement) =>
	within(canvasElement).findByTestId('welcome-opening-tap')

const opacityOf = (el: Element) => Number(getComputedStyle(el).opacity)

/** The waiting picture of Beam, a tap, the film, and then the way on. */
export const FromTheTapToTheName = {
	render: () => story(),
	play: async ({ canvasElement }) => {
		const canvas = within(canvasElement)
		const opening = openingOf(canvasElement)
		await drawn(opening)
		// @spec components/infrastructure/fan/web/route/welcome "The waiting picture"
		await expect(opening).toHaveAttribute('data-state', 'waiting')
		const box = (el: Element) => {
			const { width, height } = el.getBoundingClientRect()
			return [width, height]
		}
		const screen = [innerWidth, innerHeight]
		await expect(box(opening.querySelector('canvas')!)).toEqual(screen)
		const tap = await tapIn(canvasElement)
		await expect(box(tap)).toEqual(screen)

		await userEvent.click(tap)
		await waitFor(() =>
			expect(opening).toHaveAttribute('data-state', 'playing'),
		)
		await expect(canvas.queryByTestId('welcome-opening-tap')).toBeNull()
		await complete(canvasElement)
		expectTargets(opening, 'button')
	},
} satisfies Story

/** Nobody has tapped for 4 seconds: the words and the way on fade in. */
export const WaitingWithWords = {
	render: () => story([standInFilm]),
	play: async ({ canvasElement }) => {
		const opening = openingOf(canvasElement)
		const tap = await tapIn(canvasElement)
		await expect(tap).toHaveAccessibleName(/^Tap to play/)
		const words = opening.querySelector('.welcome-opening-words')!
		await expect(opacityOf(words)).toBe(0)
		const on = await complete(canvasElement)
		await waitFor(() => expect(opacityOf(words)).toBe(1), { timeout: 5000 })
		// The words leave the tap to the picture, the way on takes its own.
		const at = (el: Element) => {
			const { left, top, width, height } = el.getBoundingClientRect()
			return document.elementFromPoint(left + width / 2, top + height / 2)
		}
		await expect(at(words)).toBe(tap)
		await expect(on.contains(at(on))).toBe(true)
		expectTargets(opening, '.welcome-opening-on')
		await expect(document.documentElement.scrollWidth).toBe(innerWidth)
	},
} satisfies Story

/** The same on a wide screen, where the words grow with the picture. */
export const WaitingWithWordsOnAWideScreen = {
	globals: { viewport: { value: 'desktop', isRotated: false } },
	render: () => story([standInFilm], 'signal'),
	play: WaitingWithWords.play,
} satisfies Story

/** The visitor's film plays: nothing stands over the picture. */
export const Playing = {
	render: () => story([standInEndlessFilm]),
	play: async ({ canvasElement }) => {
		const opening = openingOf(canvasElement)
		await userEvent.click(await tapIn(canvasElement))
		await waitFor(() =>
			expect(opening).toHaveAttribute('data-state', 'playing'),
		)
		await waitFor(() =>
			expect(opening.querySelectorAll('button')).toHaveLength(0),
		)
	},
} satisfies Story

/** The name is complete: only the way on stands over it. */
export const Complete = {
	render: () => story([standInFilm]),
	play: async ({ canvasElement }) => {
		const opening = openingOf(canvasElement)
		await userEvent.click(await tapIn(canvasElement))
		await complete(canvasElement)
		await expect(opening.querySelectorAll('button')).toHaveLength(1)
		expectTargets(opening, 'button')
		await expect(document.documentElement.scrollWidth).toBe(innerWidth)
	},
} satisfies Story

/** The same on a wide screen. */
export const CompleteOnAWideScreen = {
	globals: { viewport: { value: 'desktop', isRotated: false } },
	render: () => story([standInFilm]),
	play: Complete.play,
} satisfies Story

/** Horizon waits for no tap. */
export const PlayingByItself = {
	render: () => story([standInFilm], 'horizon'),
	play: async ({ canvasElement }) => {
		const canvas = within(canvasElement)
		await drawn(openingOf(canvasElement))
		await complete(canvasElement)
		await expect(canvas.queryByTestId('welcome-opening-tap')).toBeNull()
	},
} satisfies Story

/** Reads the opacity of the name as text until the first picture is drawn. */
async function opacitiesUntilDrawn(opening: HTMLElement): Promise<number[]> {
	const name = opening.querySelector('.welcome-opening-name')!
	const seen: number[] = []
	while (!opening.hasAttribute('data-drawn')) {
		seen.push(opacityOf(name))
		await new Promise((resolve) => requestAnimationFrame(resolve))
	}
	return seen
}

/** The first picture is there in half a second: the text never flashes up. */
export const FirstPictureComesQuickly = {
	render: () => story([standInLateFilm(500)]),
	play: async ({ canvasElement }) => {
		// @spec components/infrastructure/fan/web/route/welcome "The first picture comes quickly"
		const opening = openingOf(canvasElement)
		const seen = await opacitiesUntilDrawn(opening)
		await expect(Math.max(0, ...seen)).toBe(0)
		await expect(getComputedStyle(opening).backgroundColor).toBe('oklch(0 0 0)')
	},
} satisfies Story

/** The first picture takes 3 seconds: the text stands in for it after one. */
export const FirstPictureComesLate = {
	render: () => story([standInLateFilm(3000)]),
	play: async ({ canvasElement }) => {
		// @spec components/infrastructure/fan/web/route/welcome "The first picture comes late"
		const opening = openingOf(canvasElement)
		const seen = await opacitiesUntilDrawn(opening)
		await expect(seen[0]).toBe(0)
		await expect(seen.at(-1)).toBe(1)
		const name = opening.querySelector('.welcome-opening-name')!
		await waitFor(() => expect(opacityOf(name)).toBe(0))
	},
} satisfies Story

/**
 * Under reduced motion the finished name stands from the first picture on, and
 * no tap is asked for. Without the preference the picture waits for one.
 */
export const ReducedMotion = {
	tags: ['reduced-motion'],
	render: () => story(),
	play: async ({ canvasElement }) => {
		const canvas = within(canvasElement)
		await drawn(openingOf(canvasElement))
		if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
			await tapIn(canvasElement)
			return
		}
		await complete(canvasElement)
		await expect(canvas.queryByTestId('welcome-opening-tap')).toBeNull()
	},
} satisfies Story

/** The browser cannot draw the film: the name as text and the way on. */
export const TextOnly = {
	render: () => story([noFilm]),
	play: async ({ canvasElement }) => {
		const canvas = within(canvasElement)
		await complete(canvasElement)
		const opening = openingOf(canvasElement)
		await expect(opening).not.toHaveAttribute('data-drawn')
		await expect(opening.querySelectorAll('button')).toHaveLength(1)
		// The text fills the width of the screen, or the height on a flat one.
		const name = canvas.getByText('Liverty Music').getBoundingClientRect()
		await expect(
			Math.max(name.width / innerWidth, name.height / innerHeight),
		).toBeGreaterThan(0.7)
		await expect(name.width).toBeLessThanOrEqual(innerWidth)
	},
} satisfies Story

/** The text alone on a wide screen, where the height limits it. */
export const TextOnlyOnAWideScreen = {
	globals: { viewport: { value: 'desktop', isRotated: false } },
	render: () => story([noFilm]),
	play: TextOnly.play,
} satisfies Story

/** The way on stands clear of the home indicator; the picture reaches every edge. */
export const SafeAreas = {
	render: () => story([standInFilm]),
	play: async ({ canvasElement }) => {
		const on = await complete(canvasElement)
		await atSize(844, 390, async () => {
			await withSafeArea({ left: 59, right: 44, bottom: 21 }, async () => {
				const box = (el: Element) => el.getBoundingClientRect()
				await waitFor(() =>
					expect(box(on).bottom).toBeLessThanOrEqual(390 - 21),
				)
				const picture = box(canvasElement.querySelector('canvas')!)
				await expect([picture.left, picture.right]).toEqual([0, 844])
				await expect([picture.top, picture.bottom]).toEqual([0, 390])
			})
		})
	},
} satisfies Story

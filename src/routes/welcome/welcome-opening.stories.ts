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
import { standInFilm } from './opening/stand-in-player.fixture'
import { WelcomeOpening } from './welcome-opening'

// `Playing` and `ReducedMotion` draw the real film. Its pictures are checked in
// opening/*.browser.spec.ts; the stories check what stands around them, on a
// small screen, because WebGL runs in software in CI.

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

const soundIn = (canvasElement: HTMLElement) =>
	within(canvasElement).getByTestId('welcome-opening-sound')

/** Beam plays: the sound and pause controls and, once the name is complete, the way on. */
export const Playing = {
	render: () => story(),
	play: async ({ canvasElement }) => {
		const opening = openingOf(canvasElement)
		await drawn(opening)
		await complete(canvasElement)
		// The picture fills the screen, and every control takes a 48 px tap.
		const picture = opening.querySelector('canvas')!.getBoundingClientRect()
		await expect([picture.width, picture.height]).toEqual([
			innerWidth,
			innerHeight,
		])
		expectTargets(opening, 'button')
	},
} satisfies Story

/** The opening starts silent, and its sound control says so. */
export const SoundOff = {
	render: () => story([standInFilm]),
	play: async ({ canvasElement }) => {
		await drawn(openingOf(canvasElement))
		await expect(soundIn(canvasElement)).toHaveAccessibleName(
			/^(Sound is off|サウンドはオフ)$/,
		)
	},
} satisfies Story

/** The visitor turned the sound on, and it is ready. */
export const SoundOn = {
	render: () => story([standInFilm], 'signal'),
	play: async ({ canvasElement }) => {
		await drawn(openingOf(canvasElement))
		await userEvent.click(soundIn(canvasElement))
		await waitFor(() =>
			expect(soundIn(canvasElement)).toHaveAccessibleName(
				/^(Sound is on|サウンドはオン)$/,
			),
		)
	},
} satisfies Story

/** Horizon has no sound, so only the pause control stands beside the way on. */
export const FilmWithoutASound = {
	render: () => story([standInFilm], 'horizon'),
	play: async ({ canvasElement }) => {
		const canvas = within(canvasElement)
		await drawn(openingOf(canvasElement))
		await expect(canvas.getByTestId('welcome-opening-pause')).toBeVisible()
		await expect(canvas.queryByTestId('welcome-opening-sound')).toBeNull()
	},
} satisfies Story

/** The visitor held the picture: the control stays and offers to go on. */
export const Paused = {
	render: () => story([standInFilm]),
	play: async ({ canvasElement }) => {
		const canvas = within(canvasElement)
		await drawn(openingOf(canvasElement))
		const pause = canvas.getByTestId('welcome-opening-pause')
		await expect(pause).toHaveAccessibleName(/^(Pause|一時停止)$/)
		await userEvent.click(pause)
		await waitFor(() => expect(pause).toHaveAccessibleName(/^(Play|再生)$/))
	},
} satisfies Story

/**
 * Under reduced motion the finished name stands from the first picture on, and
 * there is nothing to pause. Without the preference the film plays.
 */
export const ReducedMotion = {
	tags: ['reduced-motion'],
	render: () => story(),
	play: async ({ canvasElement }) => {
		const canvas = within(canvasElement)
		const opening = openingOf(canvasElement)
		await drawn(opening)
		if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
			await canvas.findByTestId('welcome-opening-pause')
			return
		}
		await complete(canvasElement)
		await expect(canvas.queryByTestId('welcome-opening-pause')).toBeNull()
		await expect(canvas.queryByTestId('welcome-opening-sound')).toBeNull()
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
		await expect(canvas.queryByTestId('welcome-opening-pause')).toBeNull()
		await expect(canvas.queryByTestId('welcome-opening-sound')).toBeNull()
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

/** On a screen 320 px wide the three controls keep their size and their distance. */
export const Width320 = {
	render: () => story([standInFilm]),
	play: async ({ canvasElement }) => {
		const opening = openingOf(canvasElement)
		await drawn(opening)
		await complete(canvasElement)
		await expect(innerWidth).toBe(320)
		await expect(opening.querySelectorAll('button')).toHaveLength(3)
		expectTargets(opening, 'button')
		await expect(document.documentElement.scrollWidth).toBe(320)
	},
} satisfies Story

/** The controls stand clear of a camera beside the screen and of the home indicator. */
export const SafeAreas = {
	render: () => story([standInFilm]),
	play: async ({ canvasElement }) => {
		const canvas = within(canvasElement)
		await complete(canvasElement)
		await atSize(844, 390, async () => {
			await withSafeArea({ left: 59, right: 44, bottom: 21 }, async () => {
				const box = (el: Element) => el.getBoundingClientRect()
				const pause = canvas.getByTestId('welcome-opening-pause')
				await waitFor(() =>
					expect(box(pause).right).toBeLessThanOrEqual(844 - 44),
				)
				const sound = soundIn(canvasElement)
				await expect(box(sound).left).toBeGreaterThanOrEqual(59)
				await expect(box(sound).bottom).toBeLessThanOrEqual(390 - 21)
				// The picture itself reaches both edges.
				const picture = box(canvasElement.querySelector('canvas')!)
				await expect([picture.left, picture.right]).toEqual([0, 844])
			})
		})
	},
} satisfies Story

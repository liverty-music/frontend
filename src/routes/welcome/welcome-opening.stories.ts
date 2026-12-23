import {
	defineAureliaStory,
	type Meta,
	type StoryObj,
} from '@aurelia/storybook'
import { Registration } from 'aurelia'
import { expect, userEvent, waitFor, within } from 'storybook/test'

import { withSafeArea } from '../../../.storybook/gestures'
import { nextPaint } from '../../../.storybook/motion'
import { expectTargets } from '../../../.storybook/target-size'
import { atSize } from '../../../.storybook/viewport'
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
	parameters: {
		fitsScreen: {
			disable:
				'the row of tabs is as wide as the screen and scrolls sideways on a narrow one; Width320 checks that the page does not',
		},
	},
} satisfies Meta<typeof WelcomeOpening>

export default meta
type Story = StoryObj<typeof meta>

const noFilm = Registration.instance(IOpeningPlayerLoader, {
	start: async () => {
		throw new Error('WebGL2 is unavailable')
	},
})

const story = (items: ReturnType<typeof Registration.instance>[] = []) =>
	defineAureliaStory({
		template: '<welcome-opening></welcome-opening>',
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

/** Horizon plays: the tabs, the pause control and, once the name is complete, the way on. */
export const Playing = {
	render: () => story(),
	play: async ({ canvasElement }) => {
		const opening = openingOf(canvasElement)
		await drawn(opening)
		await complete(canvasElement)
		// The picture fills the screen above the tabs, and every control in view
		// takes a 48 px tap.
		const picture = opening.querySelector('canvas')!.getBoundingClientRect()
		const tabs = opening
			.querySelector('welcome-film-tabs')!
			.getBoundingClientRect()
		await expect(picture.width).toBe(innerWidth)
		await expect(Math.abs(picture.bottom - tabs.top)).toBeLessThanOrEqual(1)
		await expect(tabs.height).toBeGreaterThanOrEqual(48)
		expectTargets(opening, 'button, label:first-of-type')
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
		await userEvent.click(canvas.getByRole('radio', { name: 'Beam' }))
		await expect(canvas.getByRole('radio', { name: 'Beam' })).toBeChecked()
		await complete(canvasElement)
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
		await expect(canvas.queryByRole('radio')).toBeNull()
		await expect(canvas.queryByTestId('welcome-opening-pause')).toBeNull()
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

const expectInView = (el: HTMLElement) => {
	const { left, right } = el.getBoundingClientRect()
	expect(left).toBeGreaterThanOrEqual(0)
	expect(right).toBeLessThanOrEqual(innerWidth)
}

/** On a screen 320 px wide the row of tabs scrolls and shows the selected one. */
export const Width320 = {
	render: () => story([standInFilm]),
	play: async ({ canvasElement }) => {
		// @spec components/infrastructure/fan/web/route/welcome "A narrow phone"
		const canvas = within(canvasElement)
		await expect(innerWidth).toBe(320)
		const opening = openingOf(canvasElement)
		const centreOf = (name: string): number => {
			const { left, right } = canvas.getByText(name).getBoundingClientRect()
			return (left + right) / 2
		}
		await expect(centreOf('Warp')).toBeGreaterThan(320)
		// The row has told its first size, so what follows answers the choice alone.
		await nextPaint()
		// A click without focus: the browser brings a focused tab into view by
		// itself, a tapped one it does not.
		canvas.getByText('Warp').click()
		await waitFor(() => expectInView(canvas.getByText('Warp')))
		canvas.getByText('Beam').click()
		await waitFor(() => expect(centreOf('Beam')).toBeCloseTo(160, 0))
		canvas.getByText('Warp').click()
		await waitFor(() => expectInView(canvas.getByText('Warp')))
		await expect(document.documentElement.scrollWidth).toBe(320)
		await expect(opening.scrollWidth).toBe(320)
		await drawn(opening)
	},
} satisfies Story

/** A tab selected on a phone held sideways is still in view once it is turned. */
export const TurnedPhone = {
	render: () => story([standInFilm]),
	play: async ({ canvasElement }) => {
		const canvas = within(canvasElement)
		const warp = canvas.getByText('Warp')
		await atSize(915, 412, async () => {
			// Every tab fits, so nothing scrolls when Warp is selected.
			warp.click()
			await waitFor(() =>
				expect(canvas.getByRole('radio', { name: 'Warp' })).toBeChecked(),
			)
			expectInView(warp)
		})
		await waitFor(() => expectInView(warp))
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
				const row = canvasElement.querySelector('.welcome-film-row')!
				await expect(box(row).left).toBeGreaterThanOrEqual(59)
				await expect(box(row).right).toBeLessThanOrEqual(844 - 44)
				await expect(box(row).bottom).toBeLessThanOrEqual(390 - 21)
				// The picture itself reaches both edges.
				const picture = box(canvasElement.querySelector('canvas')!)
				await expect([picture.left, picture.right]).toEqual([0, 844])
			})
		})
	},
} satisfies Story

/** The tabs from the keyboard: one Tab stop, the arrow keys select. */
export const FromTheKeyboard = {
	render: () => story([standInFilm]),
	play: async ({ canvasElement }) => {
		const canvas = within(canvasElement)
		const horizon = canvas.getByRole('radio', { name: 'Horizon' })
		horizon.focus()
		await userEvent.keyboard('{ArrowRight}')
		const scratch = canvas.getByRole('radio', { name: 'Scratch' })
		await expect(document.activeElement).toBe(scratch)
		await waitFor(() => expect(scratch).toBeChecked())
	},
} satisfies Story

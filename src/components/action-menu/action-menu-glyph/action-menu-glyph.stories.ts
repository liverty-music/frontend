import {
	defineAureliaStory,
	type Meta,
	type StoryObj,
} from '@aurelia/storybook'
import { expect } from 'storybook/test'

import { ActionMenuGlyph } from './action-menu-glyph'

const meta = {
	title: 'Components/ActionMenuGlyph',
	component: ActionMenuGlyph,
	argTypes: {
		open: {
			control: 'boolean',
			description: 'The arc is open: the close cross shows, not the equalizer.',
		},
	},
	args: { open: false },
} satisfies Meta<typeof ActionMenuGlyph>

export default meta
type Story = StoryObj<typeof meta>

const render: Story['render'] = (args) =>
	defineAureliaStory({
		template: `<div style="inline-size: 24px; block-size: 24px; color: var(--color-on-surface)">
			<action-menu-glyph open.bind="open"></action-menu-glyph>
		</div>`,
		props: args,
		register: [ActionMenuGlyph],
	})

/** The arc is closed: the equalizer. */
export const Closed = {
	render,
	args: { open: false },
	play: async ({ canvasElement }) => {
		const glyph = canvasElement.querySelector('.action-menu-glyph')
		await expect(glyph).toHaveAttribute('data-open', 'false')
		await expect(canvasElement.querySelectorAll('.fab-bar')).toHaveLength(3)
	},
} satisfies Story

/** The arc is open: the close cross. */
export const Open = {
	render,
	args: { open: true },
	play: async ({ canvasElement }) => {
		const glyph = canvasElement.querySelector('.action-menu-glyph')
		await expect(glyph).toHaveAttribute('data-open', 'true')
		await expect(canvasElement.querySelector('.fab-close')).not.toBeNull()
	},
} satisfies Story

/** Puts the Animation setting on the root, as the app does, for one story. */
const animation = (value: 'on' | 'off') => () => {
	document.documentElement.dataset.animation = value
	return () => {
		delete document.documentElement.dataset.animation
	}
}

const bars = (canvasElement: HTMLElement) =>
	[...canvasElement.querySelectorAll('.fab-bar')].map((bar) => {
		const style = getComputedStyle(bar)
		return {
			name: style.animationName,
			seconds: Number.parseFloat(style.animationDuration),
			count: style.animationIterationCount,
		}
	})

/** Closed with Animation on: each bar sways on its own period. */
export const IdleSways = {
	tags: ['reduced-motion'],
	render,
	args: { open: false },
	beforeEach: animation('on'),
	play: async ({ canvasElement }) => {
		// @spec components/infrastructure/fan/web/global/action-menu "Idle glyph sways"
		const sway = bars(canvasElement)
		await expect(sway.map((b) => b.seconds)).toEqual([4.2, 3.4, 5])
		await expect(sway.map((b) => b.count)).toEqual([
			'infinite',
			'infinite',
			'infinite',
		])
		await expect(new Set(sway.map((b) => b.name)).size).toBe(3)
		await expect(
			canvasElement.querySelector('.fab-bar')?.getAnimations(),
		).toHaveLength(1)
	},
} satisfies Story

/** Closed with Animation off: the bars stand still. */
export const IdleStill = {
	render,
	args: { open: false },
	beforeEach: animation('off'),
	play: async ({ canvasElement }) => {
		// @spec components/infrastructure/fan/web/global/action-menu "Idle glyph is still"
		await expect(bars(canvasElement).map((b) => b.name)).toEqual([
			'none',
			'none',
			'none',
		])
	},
} satisfies Story

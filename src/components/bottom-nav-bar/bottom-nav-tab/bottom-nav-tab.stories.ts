import {
	defineAureliaStory,
	type Meta,
	type StoryObj,
} from '@aurelia/storybook'
import { expect, waitFor } from 'storybook/test'

import {
	hoverPointer,
	pressAndHold,
	releasePointer,
} from '../../../../.storybook/gestures'
import { pausableAnimations, seekMotion } from '../../../../.storybook/motion'
import { transitionsEnded } from '../../../../.storybook/transitions-ended'
import { BottomNavTab } from './bottom-nav-tab'

const meta = {
	title: 'Components/BottomNavTab',
	component: BottomNavTab,
} satisfies Meta<typeof BottomNavTab>

export default meta
type Story = StoryObj<typeof meta>

const TAB = {
	id: 'timetable',
	path: ['timetable'],
	isActive: false,
	data: { icon: 'home', labelKey: 'nav.timetable' },
}

/**
 * One tab in a 90 x 64 px cell, as the bar lays it out. The selected tab's
 * state-layer fill is the bar's (bottom-nav-bar stories).
 */
const render =
	(active: boolean): Story['render'] =>
	() =>
		defineAureliaStory({
			template: `
				<nav style="display: grid; grid-template-columns: 90px; block-size: 64px">
					<bottom-nav-tab tab.bind="tab" active.bind="active"></bottom-nav-tab>
				</nav>
			`,
			props: { tab: TAB, active },
			register: [BottomNavTab],
		})

const tab = (root: HTMLElement) =>
	root.querySelector('.nav-tab') as HTMLAnchorElement

/** Not selected: on-surface-variant, an empty pill, the plain label weight. */
export const Unselected = {
	render: render(false),
	play: async ({ canvasElement }) => {
		const link = tab(canvasElement)
		await expect(link.getBoundingClientRect().height).toBe(64)
		await expect(getComputedStyle(link, '::after').content).toBe('none')
		const label = link.querySelector('.nav-label') as Element
		await expect(getComputedStyle(label).fontWeight).toBe('500')
	},
} satisfies Story

/**
 * Selected: brand accent, a 56 x 32 pill behind the icon, nothing on the
 * top edge, the emphasized label.
 */
export const Selected = {
	render: render(true),
	play: async ({ canvasElement }) => {
		const link = tab(canvasElement)
		await expect(link.dataset.active).toBe('true')
		await expect(getComputedStyle(link, '::after').content).toBe('none')
		const pill = (
			link.querySelector('.nav-indicator') as HTMLElement
		).getBoundingClientRect()
		await expect([pill.width, pill.height]).toEqual([56, 32])
		const label = link.querySelector('.nav-label') as Element
		await expect(getComputedStyle(label).fontWeight).toBe('600')
	},
} satisfies Story

const layerOpacity = (root: HTMLElement) =>
	Number(
		getComputedStyle(root.querySelector('.nav-indicator') as Element, '::after')
			.opacity,
	)

/**
 * A press draws the state layer in the 56 x 32 pill only, on a tab that is
 * not selected (no fill), and nothing stays once the finger lifts.
 */
export const StateLayerInPill = {
	render: render(false),
	play: async ({ canvasElement }) => {
		const link = tab(canvasElement)
		const pill = link.querySelector('.nav-indicator') as HTMLElement
		// @spec components/infrastructure/fan/web/global/bottom-nav-bar "Pressing a tab on a phone"
		await expect(layerOpacity(canvasElement)).toBe(0)
		const layer = getComputedStyle(pill, '::after')
		await expect([layer.width, layer.height]).toEqual(['56px', '32px'])
		await expect(layer.borderRadius).not.toBe('0px')
		// The tab and its label carry no layer of their own.
		await expect(getComputedStyle(link, '::before').content).toBe('none')
		await expect(getComputedStyle(link, '::after').content).toBe('none')
		await expect(getComputedStyle(pill, '::before').opacity).toBe('0')
		// Lifting the finger clicks the link: keep the story page where it is.
		link.addEventListener('click', (e) => e.preventDefault())
		if (await pressAndHold('.nav-tab')) {
			await transitionsEnded(link)
			await expect(layerOpacity(canvasElement)).toBeCloseTo(0.1, 2)
			await releasePointer()
			await expect(link.matches(':active')).toBe(false)
			await transitionsEnded(link)
			// A mouse still rests on the tab and keeps the hover layer; a touch
			// screen, which cannot hover, keeps none.
			await expect(layerOpacity(canvasElement)).toBeCloseTo(
				matchMedia('(hover: hover)').matches ? 0.08 : 0,
				2,
			)
		}
	},
} satisfies Story

/** A mouse resting on the tab draws the 8 % hover layer behind the icon. */
export const StateLayerOnHover = {
	render: render(false),
	play: async ({ canvasElement }) => {
		const link = tab(canvasElement)
		// @spec components/infrastructure/fan/web/global/bottom-nav-bar "Hovering a tab with a mouse"
		const hovered = await hoverPointer(link)
		if (hovered && matchMedia('(hover: hover)').matches) {
			await expect(link.matches(':hover')).toBe(true)
			await transitionsEnded(link)
			await expect(layerOpacity(canvasElement)).toBeCloseTo(0.08, 2)
		}
	},
} satisfies Story

const iconOf = (root: HTMLElement) =>
	root.querySelector('svg-icon') as HTMLElement

/**
 * The fan taps the tab: its icon fills and hops about 4 px, and the tab keeps
 * its size. Under reduced motion it fills where it is.
 */
export const HopsWhenSelected = {
	tags: ['reduced-motion'],
	render: () =>
		defineAureliaStory({
			template: `
				<nav style="display: grid; grid-template-columns: 90px; block-size: 64px">
					<bottom-nav-tab tab.bind="tab" active.bind="active" just-selected.bind="active"></bottom-nav-tab>
				</nav>
				<button type="button" id="select" click.trigger="active = true">選ぶ</button>
			`,
			props: { tab: TAB, active: false },
			register: [BottomNavTab],
		}),
	play: async ({ canvasElement }) => {
		const link = tab(canvasElement)
		const icon = iconOf(canvasElement)
		const at = () => icon.getBoundingClientRect().top
		const rest = at()
		const size = link.getBoundingClientRect()
		await expect(icon.querySelector('path[fill="currentColor"]')).toBeNull()
		canvasElement.querySelector<HTMLElement>('#select')?.click()
		await waitFor(() =>
			expect(icon.querySelector('path[fill="currentColor"]')).not.toBeNull(),
		)
		const hop = icon
			.getAnimations()
			.filter((a) => (a as CSSAnimation).animationName === 'icon-hop')

		// @spec components/infrastructure/fan/web/global/bottom-nav-bar "Reduced motion"
		if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
			await expect(pausableAnimations(icon)).toHaveLength(0)
			await expect(at()).toBe(rest)
			return
		}
		// @spec components/infrastructure/fan/web/global/bottom-nav-bar "Selecting My Artists"
		await expect(hop).toHaveLength(1)
		await expect(hop[0].effect?.getComputedTiming().endTime).toBe(350)
		const tops: number[] = []
		for (const progress of [0, 0.2, 0.4, 0.7, 0.999]) {
			await seekMotion(hop, progress)
			tops.push(rest - at())
			await expect(link.getBoundingClientRect()).toEqual(size)
		}
		await expect(tops[0]).toBeCloseTo(0, 1)
		await expect(Math.max(...tops)).toBeGreaterThanOrEqual(4)
		await expect(Math.max(...tops)).toBeLessThan(6)
		await expect(tops[4]).toBeCloseTo(0, 0)
		hop[0].finish()
	},
} satisfies Story

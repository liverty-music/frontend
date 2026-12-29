import { ICurrentRoute, IRouter, IRouterEvents } from '@aurelia/router'
import { tasksSettled } from '@aurelia/runtime'
import {
	defineAureliaStory,
	type Meta,
	type StoryObj,
} from '@aurelia/storybook'
import { CustomElement, Registration } from 'aurelia'
import { expect, waitFor } from 'storybook/test'

import { resolveColor } from '../../../.storybook/contrast'
import { hoverPointer } from '../../../.storybook/gestures'
import { expectScreenshot } from '../../../.storybook/screenshot'
import { expectTargets } from '../../../.storybook/target-size'
import { transitionsEnded } from '../../../.storybook/transitions-ended'
import { atWidth } from '../../../.storybook/viewport'
import { IActionMenuService } from '../../services/action-menu-service'
import { BottomNavBar } from './bottom-nav-bar'
import type { NavTab } from './bottom-nav-tab/bottom-nav-tab'

/** The four tabs of the shell. */
const TABS: NavTab[] = [
	{ id: 'timetable', icon: 'home', labelKey: 'nav.timetable' },
	{ id: 'discovery', icon: 'discovery', labelKey: 'nav.discovery' },
	{ id: 'my-artists', icon: 'my-artists', labelKey: 'nav.myArtists' },
	{ id: 'tickets', icon: 'ticket', labelKey: 'nav.tickets' },
].map((tab) => ({ ...tab, path: tab.id }))

/** What the router's record of the displayed route says while a tab shows. */
const showing = (id: string) => [{ config: { id, data: {} } }]
const currentRoute = { parameterInformation: showing('timetable') }

/** Fakes for the router and the launcher: the bar reads nothing else. */
const items = [
	Registration.instance(ICurrentRoute, currentRoute),
	Registration.instance(IRouter, { load: async () => true }),
	Registration.instance(IRouterEvents, {
		subscribe: () => ({ dispose: () => undefined }),
	}),
	// One launcher action: the FAB shows and the bar cuts its notch.
	Registration.instance(IActionMenuService, {
		actions: [{ id: 'help', icon: 'info', labelKey: 'fab.help' }],
	}),
]

const meta = {
	title: 'Components/BottomNavBar',
	component: BottomNavBar,
} satisfies Meta<typeof BottomNavBar>

export default meta
type Story = StoryObj<typeof meta>

/** The bar at the bottom of a phone screen; `safeArea` stands in for env(). */
const render =
	(safeArea = 0): Story['render'] =>
	() =>
		defineAureliaStory({
			template: `
				<div style="position: fixed; inset-inline: 0; inset-block-end: 0">
					<bottom-nav-bar tabs.bind="tabs" style="--_safe-area-bottom: ${safeArea}px"></bottom-nav-bar>
				</div>
			`,
			props: { tabs: TABS },
			register: [BottomNavBar],
			items,
		})

const bar = (root: HTMLElement) =>
	root.querySelector('bottom-nav-bar nav') as HTMLElement

async function tabsShown(root: HTMLElement): Promise<HTMLElement[]> {
	await waitFor(() => expect(root.querySelectorAll('.nav-tab')).toHaveLength(4))
	return [...root.querySelectorAll<HTMLElement>('.nav-tab')]
}

/**
 * Each tab: a 24 px icon above its label, in label-medium (12 px, 0.5 px
 * tracking) or, on a bar narrower than 360 px, label-small with no tracking
 * (11 px); the selected tab's label in the emphasized weight.
 */
async function expectTabParts(
	tabs: HTMLElement[],
	type: { size: string; tracking: string },
): Promise<void> {
	for (const tab of tabs) {
		const icon = tab.querySelector('svg-icon') as HTMLElement
		// @spec components/infrastructure/fan/web/global/design-tokens "An icon standing on its own"
		await expect(icon.getBoundingClientRect().width).toBe(24)
		const label = getComputedStyle(tab.querySelector('.nav-label') as Element)
		await expect(label.fontSize).toBe(type.size)
		await expect(label.lineHeight).toBe('16px')
		await expect(label.letterSpacing).toBe(type.tracking)
		await expect(label.fontWeight).toBe(
			tab.dataset.active === 'true' ? '600' : '500',
		)
	}
}

const LABEL_MEDIUM = { size: '12px', tracking: '0.5px' }
// A zero letter-spacing computes to `normal`.
const LABEL_SMALL_UNTRACKED = { size: '11px', tracking: 'normal' }

/** A phone without a bottom safe area. */
export const BarHeight = {
	tags: ['latin-metrics'],
	render: render(),
	play: async ({ canvasElement }) => {
		const tabs = await tabsShown(canvasElement)
		// @spec components/infrastructure/fan/web/global/bottom-nav-bar "Bar height"
		await expect(bar(canvasElement).getBoundingClientRect().height).toBe(64)
		for (const tab of tabs) {
			await expect(tab.getBoundingClientRect().height).toBe(64)
		}
		await expectTabParts(tabs, LABEL_MEDIUM)
		await expectScreenshot(bar(canvasElement), 'bottom-nav-bar')
	},
} satisfies Story

/** A phone with a 34 px home indicator area below the bar. */
export const HomeIndicator = {
	render: render(34),
	play: async ({ canvasElement }) => {
		const tabs = await tabsShown(canvasElement)
		const box = bar(canvasElement).getBoundingClientRect()
		// @spec components/infrastructure/fan/web/global/bottom-nav-bar "Bar on a phone with a home indicator"
		await expect(box.height).toBe(64 + 34)
		for (const tab of tabs) {
			const t = tab.getBoundingClientRect()
			await expect(t.height).toBe(64)
			await expect(t.top).toBeCloseTo(box.top, 0)
			await expect(t.bottom).toBeLessThanOrEqual(box.bottom - 34 + 0.5)
		}
	},
} satisfies Story

/**
 * At 320 px the four tabs share the width with the FAB's slot: the labels
 * switch to label-small, every label shows in full on one line, two
 * neighbouring labels keep a gap, and each tab takes a 48 px tap without
 * reaching a neighbour. The FAB is not in this story, and stories do not load
 * the app's web font; the e2e test "Bar on a 320 px screen" checks the labels
 * and taps against the FAB with that typeface. The bar in the shell, beside
 * the FAB, is in src/app-shell.stories.ts.
 */
export const NarrowWindow = {
	tags: ['latin-metrics'],
	render: render(),
	play: async ({ canvasElement }) => {
		await atWidth(320, async () => {
			const tabs = await tabsShown(canvasElement)
			await expectTabParts(tabs, LABEL_SMALL_UNTRACKED)
			expectTargets(canvasElement, '.nav-tab')
			const labels = tabs.map(
				(tab) => tab.querySelector('.nav-label') as HTMLElement,
			)
			for (const label of labels) {
				await expect(label.getBoundingClientRect().height).toBe(16)
				await expect(label.scrollWidth).toBeLessThanOrEqual(label.clientWidth)
			}
			for (const [a, b] of [
				[0, 1],
				[2, 3],
			]) {
				const left = labels[a].getBoundingClientRect()
				const right = labels[b].getBoundingClientRect()
				await expect(right.left - left.right).toBeGreaterThanOrEqual(4)
			}
			// The inner tabs' icons stay clear of the notch, 36 px around the
			// bar's centre on its top edge (35 px wide at the icons' top).
			const centre = bar(canvasElement).getBoundingClientRect()
			const middle = centre.left + centre.width / 2
			for (const i of [1, 2]) {
				const icon = (
					tabs[i].querySelector('svg-icon') as HTMLElement
				).getBoundingClientRect()
				const nearEdge = i === 1 ? middle - icon.right : icon.left - middle
				await expect(nearEdge).toBeGreaterThanOrEqual(35)
			}
			await expectScreenshot(bar(canvasElement), 'bottom-nav-bar-320')
		})
	},
} satisfies Story

const indicator = (tab: HTMLElement) =>
	tab.querySelector('.nav-indicator') as HTMLElement

/** The pill's fill, drawn on the indicator's ::before. */
const pillStyle = (tab: HTMLElement) =>
	getComputedStyle(indicator(tab), '::before')

/** The pill's fill when selected, as the browser computes it. */
const pillFill = (root: HTMLElement) =>
	resolveColor(
		root,
		'color-mix(in oklab, var(--color-brand-accent) var(--md-state-selected), transparent)',
	)

/**
 * Selecting a tab: a 56 x 32 pill appears behind the newly selected tab's
 * icon (not its label), round from its first frame. The tab's own corner
 * radius stays 0 before, during and after the switch, and nothing is drawn
 * along its top edge. The selected attribute drives it.
 */
export const SelectionShowsPill = {
	render: render(),
	play: async ({ canvasElement }) => {
		const tabs = await tabsShown(canvasElement)
		const [home, discovery] = tabs
		const fill = pillFill(canvasElement)

		// @spec components/infrastructure/fan/web/global/bottom-nav-bar "Selecting a nav tab shows its pill"
		const pill = indicator(home)
		const icon = (
			home.querySelector('svg-icon') as HTMLElement
		).getBoundingClientRect()
		const box = pill.getBoundingClientRect()
		await expect(box.width).toBe(56)
		await expect(box.height).toBe(32)
		// Behind the icon, not the label.
		await expect(icon.top).toBeGreaterThanOrEqual(box.top)
		await expect(icon.bottom).toBeLessThanOrEqual(box.bottom)
		const label = (
			home.querySelector('.nav-label') as HTMLElement
		).getBoundingClientRect()
		await expect(label.top).toBeGreaterThanOrEqual(box.bottom)
		await expect(pillStyle(home).borderTopLeftRadius).toBe(
			resolveRadius(canvasElement, 'var(--md-sys-shape-corner-full)'),
		)
		await expect(pillStyle(home).backgroundColor).toBe(fill)
		await expect(pillStyle(home).opacity).toBe('1')

		const tabRadius = getComputedStyle(discovery).borderTopLeftRadius
		await expect(tabRadius).toBe('0px')
		const accent = resolveColor(canvasElement, 'var(--color-brand-accent)')

		// The router shows another route; the bar's own binding sets the attribute.
		const live = CustomElement.for(
			canvasElement.querySelector('bottom-nav-bar') as HTMLElement,
		).container.get(ICurrentRoute) as unknown as typeof currentRoute
		live.parameterInformation = showing('discovery')
		await waitFor(() => expect(discovery.dataset.active).toBe('true'))
		const target = indicator(discovery)
		// No corner radius runs as a transition, on the tab or its pill: the
		// pill is round from its first frame.
		const running = [discovery, target].flatMap((el) =>
			el.getAnimations({ subtree: true }),
		)
		for (const a of running) {
			await expect((a as CSSTransition).transitionProperty).not.toMatch(
				/radius/,
			)
		}
		await expect(pillStyle(discovery).borderTopLeftRadius).toBe(
			pillStyle(home).borderTopLeftRadius,
		)
		await expect(getComputedStyle(discovery).borderTopLeftRadius).toBe(
			tabRadius,
		)
		await Promise.all(running.map((a) => a.finished))
		await expect(pillStyle(discovery).backgroundColor).toBe(fill)
		await expect(pillStyle(discovery).opacity).toBe('1')
		await expect(getComputedStyle(discovery).color).toBe(accent)
		await expect(
			getComputedStyle(discovery.querySelector('.nav-label') as Element)
				.fontWeight,
		).toBe('600')
		await expect(getComputedStyle(discovery).borderTopLeftRadius).toBe(
			tabRadius,
		)
		// Nothing along the top edge: the tab has no ::after.
		await expect(getComputedStyle(discovery, '::after').content).toBe('none')
		// The tab that lost the selection drops its pill fill.
		await waitFor(() => expect(pillStyle(home).opacity).toBe('0'))
		live.parameterInformation = showing('timetable')
	},
} satisfies Story

/** A radius token as the browser computes it. */
const resolveRadius = (root: HTMLElement, value: string) => {
	const probe = document.createElement('span')
	probe.style.borderRadius = value
	root.append(probe)
	const computed = getComputedStyle(probe).borderTopLeftRadius
	probe.remove()
	return computed
}

/**
 * Hover alone selects nothing: a pointer over an unselected tab leaves its
 * pill empty and its colour as it was, while the tab that is selected keeps
 * its pill with no pointer over it. Only the state attribute changes either.
 */
export const SelectionIgnoresHover = {
	render: render(),
	play: async ({ canvasElement }) => {
		const [home, discovery] = await tabsShown(canvasElement)
		const color = getComputedStyle(discovery).color

		// @spec components/infrastructure/fan/web/global/bottom-nav-bar "Selection is driven by state, not hover"
		const hovered = await hoverPointer(discovery)
		if (hovered) await expect(discovery.matches(':hover')).toBe(true)
		// What a hover would have changed is at its end value: a transition it
		// started has run out.
		await tasksSettled()
		await transitionsEnded(discovery)
		await expect(discovery.dataset.active).toBe('false')
		await expect(pillStyle(discovery).opacity).toBe('0')
		await expect(getComputedStyle(discovery).color).toBe(color)

		// The selected tab's treatment does not depend on the pointer.
		await expect(home.dataset.active).toBe('true')
		await expect(home.matches(':hover')).toBe(false)
		await expect(pillStyle(home).backgroundColor).toBe(pillFill(canvasElement))
		await expect(pillStyle(home).opacity).toBe('1')
		await expect(getComputedStyle(home).color).toBe(
			resolveColor(canvasElement, 'var(--color-brand-accent)'),
		)
	},
} satisfies Story

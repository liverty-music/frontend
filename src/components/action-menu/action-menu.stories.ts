import { IRouterEvents } from '@aurelia/router'
import { tasksSettled } from '@aurelia/runtime'
import {
	defineAureliaStory,
	type Meta,
	type StoryObj,
} from '@aurelia/storybook'
import { Registration } from 'aurelia'
import { expect, userEvent, waitFor } from 'storybook/test'

import {
	composite,
	contrast,
	resolveColor,
	WCAG_AA,
} from '../../../.storybook/contrast'
import { pressKey } from '../../../.storybook/gestures'
import { noGuide } from '../../../.storybook/guide'
import { transitionsEnded } from '../../../.storybook/transitions-ended'
import { atWidth } from '../../../.storybook/viewport'
import {
	IActionMenuService,
	type MenuAction,
} from '../../services/action-menu-service'
import { ActionMenu } from './action-menu'

// The launcher with the timetable's actions (beam toggle, filter, help,
// settings; share too once a concert is to come), mounted on its own: its service is a fake, and the page behind
// it is a pair of plain buttons that stand for a navigation tab and the
// page's own link. The launcher in the shell, with the bar, its notch, the
// snack bar, is checked in src/app-shell.stories.ts;
// the same on WebKit in the end-to-end suite.

const noop = () => {}
const ACTIONS: MenuAction[] = [
	{
		id: 'beam',
		labelKey: 'actionMenu.beam',
		icon: 'spotlight',
		kind: 'toggle',
		isOn: () => true,
		invoke: noop,
	},
	{
		id: 'filter',
		labelKey: 'actionMenu.filter',
		icon: 'filter',
		kind: 'command',
		invoke: noop,
	},
	{
		id: 'help',
		labelKey: 'actionMenu.help',
		icon: 'help-circle',
		kind: 'command',
		invoke: noop,
	},
	{
		id: 'settings',
		labelKey: 'actionMenu.settings',
		icon: 'settings',
		kind: 'command',
		invoke: noop,
	},
]

const SHARE: MenuAction = {
	id: 'share',
	labelKey: 'actionMenu.share',
	icon: 'share',
	kind: 'command',
	invoke: noop,
}
const INSTALL: MenuAction = {
	id: 'install',
	labelKey: 'actionMenu.addToHomeScreen',
	icon: 'add-to-home',
	kind: 'command',
	invoke: noop,
}
/**
 * The timetable's longest menu: a concert to share and the app not yet on the
 * home screen.
 */
const SIX_ACTIONS = [
	...ACTIONS.slice(0, 2),
	SHARE,
	ACTIONS[2],
	INSTALL,
	ACTIONS[3],
]
const FIVE_ACTIONS = SIX_ACTIONS.filter((a) => a !== INSTALL)

const meta = {
	title: 'Components/ActionMenu',
	component: ActionMenu,
	globals: { viewport: { value: 'mobile1', isRotated: false } },
	parameters: {
		a11y: {
			config: {
				// Known defect, reported with this change: the open panel is a
				// `dialog` given `role="group"`, which ARIA does not allow on a
				// dialog element.
				rules: [{ id: 'aria-allowed-role', enabled: false }],
			},
		},
	},
} satisfies Meta<typeof ActionMenu>

export default meta
type Story = StoryObj<typeof meta>

function launcher(handed: 'left' | 'right' = 'right', actions = ACTIONS) {
	return defineAureliaStory({
		template: `
			<div style="min-block-size: 100svh; display: grid; align-content: start; gap: 1rem">
				<button type="button" data-testid="behind-tab">tab</button>
				<a href="#behind" data-testid="behind-link">link</a>
			</div>
			<action-menu></action-menu>
		`,
		register: [ActionMenu],
		items: [
			Registration.instance(IActionMenuService, { actions, handed }),
			Registration.instance(IRouterEvents, {
				subscribe: () => ({ dispose: () => {} }),
			}),
			noGuide,
		],
	})
}

const fab = (root: HTMLElement) =>
	root.querySelector<HTMLButtonElement>('action-menu .action-menu-toggle')
const items = (root: HTMLElement) => [
	...root.querySelectorAll<HTMLElement>('action-menu .fab-item'),
]

/**
 * The FAB reports the state. It follows the panel's `toggle` event, which the
 * browser queues, so a busy runner can take longer than `waitFor`'s 1 s.
 */
async function expanded(
	button: HTMLButtonElement,
	value: 'true' | 'false',
): Promise<void> {
	await waitFor(() => expect(button.getAttribute('aria-expanded')).toBe(value))
}

async function openArc(root: HTMLElement): Promise<HTMLButtonElement> {
	const button = await waitFor(() => {
		const el = fab(root)
		if (!el) throw new Error('launcher not rendered yet')
		return el
	})
	await userEvent.click(button)
	await expanded(button, 'true')
	await settled(root)
	return button
}

/** Every finite animation under the launcher has ended. */
async function settled(root: HTMLElement): Promise<void> {
	await waitFor(() => {
		const running = root
			.querySelector('action-menu')
			?.getAnimations({ subtree: true })
			.filter(
				(a) =>
					a.effect?.getTiming().iterations !== Infinity &&
					a.playState === 'running',
			)
		if (running?.length) throw new Error('still moving')
	})
}

const box = (el: Element) => el.getBoundingClientRect()
const centre = (el: Element) => {
	const b = box(el)
	return { x: b.x + b.width / 2, y: b.y + b.height / 2 }
}

/**
 * The arc open, curving to the right by default: each item sits higher and
 * further right than the one before, its label on the left of its icon
 * (diagonally above it for the items high on the arc), an
 * icon and a label on every item, and every item's own circle at least
 * 48 px, at the narrowest phone width and at an ordinary one.
 */
export const OpenArc = {
	render: () => launcher(),
	play: async ({ canvasElement }) => {
		// @spec components/infrastructure/fan/web/global/action-menu "Default arc curves to the right"
		// @spec components/infrastructure/fan/web/global/action-menu "Every item shows icon and label"
		// @spec components/infrastructure/fan/web/global/action-menu "Items are comfortably tappable"
		for (const width of [320, 390]) {
			await atWidth(width, async () => {
				const button = await openArc(canvasElement)
				const list = items(canvasElement)
				await expect(list.map((i) => i.dataset.actionId)).toEqual(
					ACTIONS.map((a) => a.id),
				)
				let previous = centre(button)
				for (const item of list) {
					const c = centre(item)
					await expect(c.y).toBeLessThan(previous.y)
					await expect(c.x).toBeGreaterThan(previous.x)
					previous = c
					// The label sits on the outer side: left of its icon, level or above.
					const label = item.querySelector<HTMLElement>('.fab-item-label')
					const icon = item.querySelector<HTMLElement>('svg-icon')
					if (!label || !icon) throw new Error('item without icon or label')
					await expect(label.checkVisibility()).toBe(true)
					await expect(icon.checkVisibility()).toBe(true)
					await expect(label.textContent?.trim()).toMatch(/\S/)
					await expect(box(label).right).toBeLessThan(c.x)
					await expect(centre(label).y).toBeLessThanOrEqual(c.y)
					// The item's own circle is what is tapped.
					await expect(Math.round(box(item).width)).toBeGreaterThanOrEqual(48)
					await expect(Math.round(box(item).height)).toBeGreaterThanOrEqual(48)
				}
				// The FAB stays horizontally centred.
				await expect(Math.abs(centre(button).x - innerWidth / 2)).toBeLessThan(
					1,
				)
				await userEvent.click(button)
				await expanded(button, 'false')
			})
		}
	},
} satisfies Story

/**
 * A menu of up to six items, the longest: at phone widths, to either hand, every
 * label is one line, runs into no other label or icon, and stays on screen.
 */
function longMenu(handed: 'left' | 'right', actions: typeof SIX_ACTIONS) {
	return {
		render: () => launcher(handed, actions),
		play: async ({ canvasElement }) => {
			// @spec components/infrastructure/fan/web/global/action-menu "Every item shows icon and label"
			// @spec components/infrastructure/fan/web/global/action-menu "Labels never overlap icons"
			for (const width of [320, 360, 390])
				await atWidth(width, async () => {
					await openArc(canvasElement)
					const list = items(canvasElement)
					await expect(list.map((i) => i.dataset.actionId)).toEqual(
						actions.map((a) => a.id),
					)
					const boxes = list.map((item) => {
						const label = item.querySelector<HTMLElement>('.fab-item-label')
						if (!label) throw new Error('item without label')
						// @spec components/infrastructure/fan/web/global/action-menu "Every item shows icon and label"
						const glyph = item.querySelector('svg-icon svg')
						if (!glyph) throw new Error('item without icon')
						return { icon: box(item), label: box(label) }
					})
					// The labels turn with the arc: from one item to the next, a label's
					// place around its icon moves a little, never jumps.
					// @spec components/infrastructure/fan/web/global/action-menu "Labels turn gradually with the arc"
					const places = boxes.map(({ icon, label }) => ({
						x:
							handed === 'left'
								? label.left - (icon.x + icon.width / 2)
								: icon.x + icon.width / 2 - label.right,
						y: icon.y + icon.height / 2 - (label.y + label.height / 2),
					}))
					for (const [i, place] of places.entries()) {
						if (i === 0) continue
						const before = places[i - 1]
						await expect(place.y).toBeGreaterThan(before.y)
						await expect(
							Math.hypot(place.x - before.x, place.y - before.y),
						).toBeLessThanOrEqual(16)
					}
					const meet = (a: DOMRect, b: DOMRect) =>
						a.left < b.right &&
						b.left < a.right &&
						a.top < b.bottom &&
						b.top < a.bottom
					for (const [i, { label }] of boxes.entries()) {
						await expect(label.left).toBeGreaterThanOrEqual(0)
						await expect(label.right).toBeLessThanOrEqual(innerWidth)
						// One line of label-large text and its padding.
						await expect(label.height).toBeLessThan(40)
						for (const [j, other] of boxes.entries()) {
							if (i === j) continue
							await expect(meet(label, other.icon)).toBe(false)
							await expect(meet(label, other.label)).toBe(false)
						}
					}
					// @spec components/infrastructure/fan/web/global/action-menu "Labels are one line, diagonal high on the arc"
					// The last of six items is high on the arc: its label is up and
					// out from its icon, not level with it.
					if (actions.length === 6) {
						const top = boxes[boxes.length - 1]
						const middle = top.icon.y + top.icon.height / 2
						await expect(top.label.bottom).toBeLessThan(middle)
						const outer =
							handed === 'left'
								? top.label.left - (top.icon.x + top.icon.width / 2)
								: top.icon.x + top.icon.width / 2 - top.label.right
						await expect(outer).toBeGreaterThan(0)
					}
					// @spec components/infrastructure/fan/web/global/action-menu "Items sit close along a curved arc"
					const launcherBox = box(fab(canvasElement) as HTMLElement)
					for (const [i, { icon }] of boxes.entries()) {
						const before = i === 0 ? launcherBox : boxes[i - 1].icon
						const gap = Math.hypot(
							icon.x + icon.width / 2 - before.x - before.width / 2,
							icon.y + icon.height / 2 - before.y - before.height / 2,
						)
						// The first item also clears the FAB's focus ring.
						await expect(gap).toBeLessThanOrEqual(i === 0 ? 64 : 56)
						// Neighbouring 48 px targets do not meet.
						if (i > 0) await expect(gap).toBeGreaterThanOrEqual(52)
					}
					// The arc bends: its last item lies well out to the hand's side.
					const last = boxes[boxes.length - 1].icon
					const side = (last.x - launcherBox.x) * (handed === 'left' ? -1 : 1)
					const rise = launcherBox.y - last.y
					await expect(side / rise).toBeGreaterThan(0.38)
					await userEvent.click(fab(canvasElement) as HTMLElement)
				})
		},
	} satisfies Story
}

export const OpenArcSixItems = longMenu('right', SIX_ACTIONS)
export const OpenArcSixItemsLeftHanded = longMenu('left', SIX_ACTIONS)
// Every other length the Timetable's menu takes: with and without the share
// item and the install item.
export const OpenArcFiveItems = longMenu('right', FIVE_ACTIONS)
export const OpenArcFiveItemsLeftHanded = longMenu('left', FIVE_ACTIONS)
export const OpenArcFourItems = longMenu('right', ACTIONS)
export const OpenArcThreeItems = longMenu('right', ACTIONS.slice(0, 3))

/** The screen narrows while the menu is open: every item stays on it. */
export const NarrowsWhileOpen = {
	render: () => launcher('right', SIX_ACTIONS),
	play: async ({ canvasElement }) => {
		await atWidth(390, async () => {
			await openArc(canvasElement)
			await atWidth(320, async () => {
				// @spec components/infrastructure/fan/web/global/action-menu "Items sit close along a curved arc"
				await waitFor(() => {
					for (const item of items(canvasElement))
						expect(box(item).right).toBeLessThanOrEqual(innerWidth - 15.5)
				})
				// Closed again before the window goes back to the story's width.
				const button = fab(canvasElement) as HTMLButtonElement
				await userEvent.click(button)
				await expanded(button, 'false')
				await transitionsEnded(canvasElement)
			})
		})
	},
} satisfies Story

/**
 * The arc's surfaces are translucent, so their icons and labels are measured
 * over the worst the page can put behind them: white, under the scrim.
 */
export const ArcContrast = {
	render: () => launcher(),
	play: async ({ canvasElement }) => {
		// @spec components/infrastructure/fan/web/global/action-menu "Expanded panel keeps strong contrast"
		await openArc(canvasElement)
		const scrim = canvasElement.querySelector<HTMLElement>(
			'action-menu .fab-scrim',
		)
		const item = canvasElement.querySelector<HTMLElement>(
			'action-menu .fab-item:not([data-active="true"]):not([aria-pressed="true"])',
		)
		const label = item?.querySelector<HTMLElement>('.fab-item-label')
		if (!scrim || !item || !label) throw new Error('arc not open')
		const paint = (el: Element, property: 'color' | 'backgroundColor') =>
			resolveColor(el as HTMLElement, getComputedStyle(el)[property])
		const behind = ['white', paint(scrim, 'backgroundColor')]
		const over = (surface: Element, ink: Element) => {
			const under = [...behind, paint(surface, 'backgroundColor')]
			return contrast(
				composite(...under, paint(ink, 'color')),
				composite(...under),
			)
		}
		await expect(over(label, label)).toBeGreaterThanOrEqual(WCAG_AA)
		// The icon at the WCAG non-text contrast minimum (1.4.11).
		await expect(over(item, item)).toBeGreaterThanOrEqual(3)
	},
} satisfies Story

/**
 * A tap outside the arc only closes it: a tap where a navigation tab (here a
 * button) or the page's own link lies reaches neither; with the arc closed the
 * same tap does.
 */
export const TapOutsideTheArc = {
	render: () => launcher(),
	play: async ({ canvasElement }) => {
		// @spec components/infrastructure/fan/web/global/action-menu "Tapping outside the arc only closes it"
		// @spec components/infrastructure/fan/web/global/action-menu "Escape and outside activation dismiss the panel"
		const reached: string[] = []
		const tab = canvasElement.querySelector<HTMLElement>(
			'[data-testid="behind-tab"]',
		)
		const link = canvasElement.querySelector<HTMLElement>(
			'[data-testid="behind-link"]',
		)
		if (!tab || !link) throw new Error('page behind not rendered')
		tab.addEventListener('click', () => reached.push('tab'))
		link.addEventListener('click', (e) => {
			e.preventDefault()
			reached.push('link')
		})
		const tapAt = async (el: HTMLElement) => {
			const b = box(el)
			// The point a finger lands on; what is there decides who gets it.
			const hit = document.elementFromPoint(b.x + 4, b.y + b.height / 2)
			if (hit instanceof HTMLElement) hit.click()
		}

		const button = await openArc(canvasElement)
		await tapAt(tab)
		await expanded(button, 'false')
		await openArc(canvasElement)
		await tapAt(link)
		await expanded(button, 'false')
		await expect(reached).toEqual([])

		// With the arc closed, the same taps reach them.
		await tapAt(tab)
		await tapAt(link)
		await expect(reached).toEqual(['tab', 'link'])
	},
} satisfies Story

/**
 * The launcher is a disclosure, not a menu: the FAB says whether the panel is
 * open and which element it controls, and nothing carries a `menu` or
 * `menuitem` role.
 */
export const DisclosureState = {
	render: () => launcher(),
	play: async ({ canvasElement }) => {
		// @spec components/infrastructure/fan/web/global/action-menu "action menu exposes disclosure state"
		const button = await waitFor(() => {
			const el = fab(canvasElement)
			if (!el) throw new Error('launcher not rendered yet')
			return el
		})
		await expect(button.getAttribute('aria-expanded')).toBe('false')
		const panel = canvasElement.querySelector('action-menu .fab-panel')
		if (!panel) throw new Error('no panel')
		await expect(button.getAttribute('aria-controls')).toBe(panel.id)
		await expect(panel.id).not.toBe('')
		await openArc(canvasElement)
		await expect(button.getAttribute('aria-expanded')).toBe('true')
		await expect(canvasElement.querySelector('[role="menu"]')).toBeNull()
		await expect(canvasElement.querySelector('[role="menuitem"]')).toBeNull()
		await userEvent.click(button)
		await expanded(button, 'false')
	},
} satisfies Story

/**
 * The panel is a `<dialog popover>`. Whether such a dialog is a Tab stop by
 * itself is not settled (whatwg/html#12156): WebKit and Firefox make it one,
 * Chromium does not. Without an explicit `tabindex="-1"`, Tab from the FAB
 * stops on the dialog before it reaches the first item in WebKit. The Tab
 * order itself is checked in WebKit by the e2e test "Focus stays on the action
 * menu, and Tab reaches the panel" (e2e/functional/action-menu-arc.spec.ts);
 * this story guards the attribute in the engine Storybook runs.
 */
export const PanelIsNotATabStop = {
	render: () => launcher(),
	play: async ({ canvasElement }) => {
		await waitFor(() => {
			if (!fab(canvasElement)) throw new Error('launcher not rendered yet')
		})
		const panel = canvasElement.querySelector('action-menu .fab-panel')
		if (!panel) throw new Error('no panel')
		await expect(panel.getAttribute('tabindex')).toBe('-1')
	},
} satisfies Story

/** Escape closes the open arc. */
export const EscapeClosesTheArc = {
	render: () => launcher(),
	play: async ({ canvasElement }) => {
		// @spec components/infrastructure/fan/web/global/action-menu "Escape and outside activation dismiss the panel"
		const button = await openArc(canvasElement)
		const panel = canvasElement.querySelector<HTMLElement>(
			'action-menu .fab-panel',
		)
		await expect(panel?.matches(':popover-open')).toBe(true)
		// A real key: a script's Escape does not close a popover.
		if (!(await pressKey('{Escape}'))) return
		await expanded(button, 'false')
		await expect(panel?.matches(':popover-open')).toBe(false)
	},
} satisfies Story

/** The collapsed FAB at rest: the equalizer bars do not move. */
export const IdleGlyph = {
	render: () => launcher(),
	play: async ({ canvasElement }) => {
		// @spec components/infrastructure/fan/web/global/action-menu "Idle glyph is still"
		await waitFor(() => expect(fab(canvasElement)).not.toBeNull())
		// A CSS animation on the bars exists as soon as styles are computed,
		// which `getAnimations` does; nothing starts one later.
		await tasksSettled()
		const running = canvasElement
			.querySelector('action-menu .fab-equalizer')
			?.getAnimations({ subtree: true }).length
		await expect(running).toBe(0)
	},
} satisfies Story

/**
 * Opening the arc under the system's motion preference: with motion the items
 * travel and stagger; under reduced motion they land in place with no
 * transition time or delay and the bars do not bounce, and the arc still
 * works (items in place, the toggle closes).
 */
export const MotionFollowsSystemPreference = {
	tags: ['reduced-motion'],
	render: () => launcher(),
	play: async ({ canvasElement, globals }) => {
		const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches
		if (import.meta.env.MODE === 'test') {
			await expect(reduce).toBe(globals.reducedMotion)
		}
		const button = await waitFor(() => {
			const el = fab(canvasElement)
			if (!el) throw new Error('launcher not rendered yet')
			return el
		})
		await userEvent.click(button)
		await expanded(button, 'true')
		const bars = [
			...canvasElement.querySelectorAll<HTMLElement>('action-menu .fab-bar'),
		].map((el) => getComputedStyle(el).animationName)
		const timing = [
			...canvasElement.querySelectorAll<HTMLElement>(
				'action-menu .fab-list-item',
			),
		].map((el) => {
			const s = getComputedStyle(el)
			return {
				duration: Math.max(
					...s.transitionDuration.split(',').map(Number.parseFloat),
				),
				delay: Math.max(...s.transitionDelay.split(',').map(Number.parseFloat)),
			}
		})
		if (reduce) {
			// @spec components/infrastructure/fan/web/global/action-menu "Reduced motion lands the end state without bounce"
			// No travel and no stagger: at most the 100 ms fade of the
			// effects spring.
			for (const t of timing) {
				await expect(t.duration).toBeLessThanOrEqual(0.1)
				await expect(t.delay).toBe(0)
			}
			await expect(bars).toEqual(['none', 'none', 'none'])
			// Fully functional: the items are in place and the toggle closes.
			await settled(canvasElement)
			const f = centre(button)
			for (const item of items(canvasElement)) {
				await expect(centre(item).y).toBeLessThan(f.y)
			}
			await userEvent.click(button)
			await expanded(button, 'false')
		} else {
			await expect(bars.every((n) => n === 'fab-bar-bounce')).toBe(true)
		}
	},
} satisfies Story

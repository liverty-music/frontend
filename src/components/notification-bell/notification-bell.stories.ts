import {
	defineAureliaStory,
	type Meta,
	type StoryObj,
} from '@aurelia/storybook'
import { expect, waitFor, within } from 'storybook/test'

import { hoverPointer } from '../../../.storybook/gestures'
import { seekMotion } from '../../../.storybook/motion'
import { expectTargets } from '../../../.storybook/target-size'
import { NotificationBell } from './notification-bell'

const meta = {
	title: 'Components/NotificationBell',
	component: NotificationBell,
	argTypes: {
		unreadCount: {
			control: 'number',
			description: 'Unread notifications; no badge at 0, null while not known.',
		},
	},
	render: (args) =>
		defineAureliaStory({
			template:
				'<notification-bell unread-count.bind="unreadCount"></notification-bell>',
			props: args,
			register: [NotificationBell],
		}),
} satisfies Meta<typeof NotificationBell>

export default meta
type Story = StoryObj<typeof meta>

export const NoUnread = {
	args: { unreadCount: 0 },
	play: async ({ canvasElement }) => {
		const canvas = within(canvasElement)
		await expect(canvas.queryByTestId('notification-bell-badge')).toBeNull()
		expectTargets(canvasElement, 'button')
		// Nothing unread: the outline bell.
		await expect(
			canvasElement.querySelector('[data-testid="notification-bell-icon"] svg'),
		).toHaveAttribute('fill', 'none')
	},
} satisfies Story

export const TwelveUnread = {
	args: { unreadCount: 12 },
	play: async ({ canvasElement }) => {
		const canvas = within(canvasElement)
		await expect(
			canvas.getByTestId('notification-bell-badge'),
		).toHaveTextContent('12')
	},
} satisfies Story

/** From a thousand on the badge reads 999+, at most four characters; the name says the same. */
export const ManyUnread = {
	args: { unreadCount: 12345 },
	play: async ({ canvasElement }) => {
		const canvas = within(canvasElement)
		await expect(
			canvas.getByTestId('notification-bell-badge'),
		).toHaveTextContent('999+')
		await expect(canvas.getByTestId('notification-bell')).toHaveAttribute(
			'aria-label',
			expect.stringContaining('999+'),
		)
	},
} satisfies Story

export const TwoUnread = {
	args: { unreadCount: 2 },
	play: async ({ canvasElement }) => {
		const canvas = within(canvasElement)
		await expect(
			canvas.getByTestId('notification-bell-badge'),
		).toHaveTextContent('2')
		// Something unread: the filled bell.
		await expect(
			canvasElement.querySelector('[data-testid="notification-bell-icon"] svg'),
		).toHaveAttribute('fill', 'currentColor')
	},
} satisfies Story

/** Pointer over the bell: the shared state layer tints it. */
export const Hovered = {
	args: { unreadCount: 0 },
	play: async ({ canvasElement }) => {
		const button = canvasElement.querySelector('button') as HTMLButtonElement
		const layer = () =>
			Number.parseFloat(getComputedStyle(button, '::before').opacity)
		await expect(layer()).toBe(0)
		if (!(await hoverPointer(button))) return
		await waitFor(() => expect(layer()).toBeCloseTo(0.08, 5))
	},
} satisfies Story

const bellIcon = (root: HTMLElement) =>
	root.querySelector('.notification-bell-icon') as HTMLElement

/** The named CSS animations that run in the bell now. */
const motions = (root: HTMLElement) =>
	bellIcon(root).getAnimations({ subtree: true }) as CSSAnimation[]
const motionNames = (root: HTMLElement) =>
	motions(root)
		.map((a) => a.animationName)
		.sort()

/**
 * A notification arrives: the bell swings from its top and dies out, and the
 * badge pops in. The first count, the same count again and a lower one move
 * nothing. Under reduced motion the bell stays still and the badge fades in.
 */
export const Arrives = {
	tags: ['reduced-motion'],
	render: () =>
		defineAureliaStory({
			template: `
				<notification-bell unread-count.bind="count" arrivals.bind="arrivals"></notification-bell>
				<button type="button" id="to-1" click.trigger="count = 1">1</button>
				<button type="button" id="to-2" click.trigger="arrive()">2</button>
			`,
			props: {
				count: 0,
				arrivals: 4,
				arrive() {
					this.count = 2
					this.arrivals++
				},
			},
			register: [NotificationBell],
		}),
	play: async ({ canvasElement }) => {
		const badge = () =>
			canvasElement.querySelector('[data-testid="notification-bell-badge"]')
		const to = async (count: number) => {
			canvasElement.querySelector<HTMLElement>(`#to-${count}`)?.click()
			await waitFor(() => expect(badge()).toHaveTextContent(String(count)))
		}
		// @spec components/infrastructure/fan/web/global/page-header "Opening the app with unread notifications"
		await expect(badge()).toBeNull()
		await to(1)
		await expect(bellIcon(canvasElement).dataset.ring).not.toBe('true')
		await expect(motions(canvasElement)).toHaveLength(0)

		await to(2)
		if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
			// @spec components/infrastructure/fan/web/global/page-header "Reduced motion"
			await expect(motionNames(canvasElement)).toEqual(['fade-from-clear'])
			await expect(
				motions(canvasElement)[0].effect?.getComputedTiming().endTime,
			).toBeLessThanOrEqual(100)
		} else {
			// @spec components/infrastructure/fan/web/global/page-header "A new notification while the app is open"
			const running = motions(canvasElement)
			await expect(motionNames(canvasElement)).toEqual([
				'badge-pop',
				'bell-swing',
			])
			const swing = running.filter((a) => a.animationName === 'bell-swing')
			const pop = running.filter((a) => a.animationName === 'badge-pop')
			await expect(swing[0].effect?.getComputedTiming().endTime).toBe(650)
			await expect(pop[0].effect?.getComputedTiming().endTime).toBe(350)
			const bell = canvasElement.querySelector('svg-icon') as HTMLElement
			const angles: number[] = []
			for (const progress of [0, 0.2, 0.45, 0.65, 0.82, 0.999]) {
				await seekMotion(swing, progress)
				angles.push(Number.parseFloat(getComputedStyle(bell).rotate) || 0)
			}
			await expect(angles.map((a) => Math.round(a) + 0)).toEqual([
				0, 14, -14, 8, -4, 0,
			])
			await seekMotion(pop, 0)
			await expect(getComputedStyle(badge() as Element).scale).toBe('0')
			for (const a of running) a.finish()
		}
		// Once, and nothing is left to play again when the bell next renders.
		await waitFor(() =>
			expect(bellIcon(canvasElement).dataset.ring).not.toBe('true'),
		)

		await to(1)
		await expect(motions(canvasElement)).toHaveLength(0)

		// Hidden in the middle of it: the motion is over, not left to play later.
		await to(2)
		await expect(bellIcon(canvasElement).dataset.ring).toBe('true')
		canvasElement.style.display = 'none'
		await waitFor(() =>
			expect(bellIcon(canvasElement).dataset.ring).not.toBe('true'),
		)
		canvasElement.style.display = ''
	},
} satisfies Story

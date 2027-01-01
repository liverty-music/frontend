import {
	defineAureliaStory,
	type Meta,
	type StoryObj,
} from '@aurelia/storybook'
import { expect, within } from 'storybook/test'

import { typefaceOf } from '../../../.storybook/typeface'
import { NotificationMockCard } from '../../components/notification-mock/notification-mock-card'
import { WelcomeNotificationDemo } from './welcome-notification-demo'

const meta = {
	title: 'Routes/Welcome/NotificationDemo',
	component: WelcomeNotificationDemo,
	argTypes: {
		exiting: {
			control: 'boolean',
			description: 'The notification dismisses upward and fades.',
		},
	},
	args: { exiting: false },
	globals: { viewport: { value: 'mobile1', isRotated: false } },
	parameters: {
		a11y: {
			// The hint pulses its opacity, so axe measures whatever frame it
			// lands on.
			context: {
				include: ['body'],
				exclude: ['.welcome-demo-hint'],
			},
		},
	},
} satisfies Meta<typeof WelcomeNotificationDemo>

export default meta
type Story = StoryObj<typeof meta>

const render: Story['render'] = (args) =>
	defineAureliaStory({
		template:
			'<welcome-notification-demo exiting.bind="exiting"></welcome-notification-demo>',
		props: args,
		register: [WelcomeNotificationDemo, NotificationMockCard],
	})

/**
 * Waiting for a tap: the lead, the mock push and the pulsing invitation. The
 * mock push reads as a real new_concerts push: the artist as the title, the
 * server's text as the body (components/entity/notification).
 */
export const Waiting = {
	render,
	args: { exiting: false },
	play: async ({ canvasElement }) => {
		await expect(
			within(canvasElement).getByTestId('welcome-demo-notification'),
		).not.toHaveAttribute('data-exiting')
		await expect(
			canvasElement.querySelector('.notification-mock-title'),
		).toHaveTextContent('Vaundy')
		await expect(
			canvasElement.querySelector('.notification-mock-text'),
		).toHaveTextContent('新着ライブが1件発表されたよ!!')
		// Its lines start at one edge, as a system notification's do, though the
		// button around it centres its text.
		const lines = canvasElement.querySelectorAll(
			'.notification-mock-title, .notification-mock-text',
		)
		await expect(lines).toHaveLength(2)
		for (const line of lines)
			await expect(getComputedStyle(line).textAlign).toBe('start')
		// @spec components/infrastructure/fan/web/global/design-tokens "Texts in the brand typeface"
		await expect(
			typefaceOf(canvasElement.querySelector('.welcome-demo-lead')),
		).toBe('851 Makapop')
	},
} satisfies Story

/**
 * Dismissing: the step is marked exiting, which plays the exit (none under
 * reduced motion).
 */
export const Exiting = {
	tags: ['reduced-motion'],
	render,
	args: { exiting: true },
	play: async ({ canvasElement }) => {
		const step = within(canvasElement).getByTestId('welcome-demo-notification')
		await expect(step).toHaveAttribute('data-exiting')
		const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
		await expect(getComputedStyle(step).animationName).toBe(
			reduced ? 'none' : 'notif-exit',
		)
	},
} satisfies Story

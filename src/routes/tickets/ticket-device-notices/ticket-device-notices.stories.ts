import {
	defineAureliaStory,
	type Meta,
	type StoryObj,
} from '@aurelia/storybook'
import { Registration } from 'aurelia'
import { expect, waitFor, within } from 'storybook/test'

import { BusyOnClickCustomAttribute } from '../../../custom-attributes/busy-on-click'
import ja from '../../../locales/ja/translation.json'
import { IAuthService } from '../../../services/auth-service'
import { TicketDeviceNotices } from './ticket-device-notices'

const meta = {
	title: 'Routes/Tickets/TicketDeviceNotices',
	component: TicketDeviceNotices,
	argTypes: {
		offline: { control: 'boolean', description: 'The list is a saved copy.' },
		device: {
			control: 'select',
			options: [
				'checking',
				'ready',
				'other-device',
				'needs-connection',
				'failed',
			],
			description: 'Whether this device can show entry codes.',
		},
		movedHere: {
			control: 'boolean',
			description: 'The codes were just taken over from another device.',
		},
		confirming: {
			control: 'boolean',
			description: 'The fan is asked to confirm the move.',
		},
	},
	args: {
		loaded: true,
		offline: false,
		saveTime: '11/10 21:05',
		device: 'ready',
		movedHere: false,
		canOfferMove: false,
		confirming: false,
		moving: false,
		moveFailure: null,
		cause: 'service',
		checkAgain: async () => {},
	},
} satisfies Meta<typeof TicketDeviceNotices>

export default meta
type Story = StoryObj<typeof meta>

const render: Story['render'] = (args) =>
	defineAureliaStory({
		template: `<div style="inline-size: 360px">
			<ticket-device-notices
				class="[ flow ]"
				loaded.bind="loaded"
				offline.bind="offline"
				save-time.bind="saveTime"
				device.bind="device"
				moved-here.bind="movedHere"
				can-offer-move.bind="canOfferMove"
				confirming.bind="confirming"
				moving.bind="moving"
				move-failure.bind="moveFailure"
				cause.bind="cause"
				check-again.bind="checkAgain"
			></ticket-device-notices>
		</div>`,
		props: args,
		register: [
			TicketDeviceNotices,
			BusyOnClickCustomAttribute,
			Registration.instance(IAuthService, { isAuthenticated: true }),
		],
	})

/** Offline: the list shown is the copy saved at a time. */
export const Offline = {
	render,
	args: { offline: true, device: 'needs-connection' },
	play: async ({ canvasElement }) => {
		const notices = canvasElement.querySelectorAll('.tickets-notice')
		await expect(notices).toHaveLength(2)
		await expect(notices[0]).toHaveTextContent('11/10 21:05')
		await expect(notices[1]).toHaveAttribute('data-tone', 'warning')
	},
} satisfies Story

/** The codes live on another device: an offer to move them here. */
export const OtherDevice = {
	render,
	args: { device: 'other-device', canOfferMove: true },
	play: async ({ canvasElement }) => {
		await expect(within(canvasElement).getAllByRole('button')).toHaveLength(1)
	},
} satisfies Story

/** The fan asked to move the codes: confirm or cancel, after a failure. */
export const ConfirmingMove = {
	render,
	args: {
		device: 'other-device',
		canOfferMove: true,
		confirming: true,
		moveFailure: {
			what: 'tickets.device.moveFailed',
			reason: 'failure.noAnswer.title',
		},
	},
	play: async ({ canvasElement }) => {
		await expect(within(canvasElement).getAllByRole('button')).toHaveLength(2)
		const note = within(canvasElement).getByRole('alert')
		await expect(note).toHaveTextContent(ja.tickets.device.moveFailed)
		await expect(note).toHaveTextContent(ja.failure.noAnswer.title)
	},
} satisfies Story

/** The codes were just taken over from another device. */
export const MovedHere = {
	render,
	args: { movedHere: true },
	play: async ({ canvasElement }) => {
		await expect(
			canvasElement.querySelectorAll('.tickets-notice'),
		).toHaveLength(1)
	},
} satisfies Story

/** The device check failed: why, and a button that checks again. */
export const DeviceFailed = {
	render,
	args: { device: 'failed', cause: 'noAnswer' },
	play: async ({ canvasElement }) => {
		const canvas = within(canvasElement)
		const alert = canvas.getByRole('alert')
		await expect(alert).toHaveTextContent(ja.tickets.device.failed)
		await expect(alert).toHaveTextContent(
			ja.failure.noAnswer.body.split('\n')[0],
		)
		// It fades in.
		const button = canvas.getByRole('button', { name: ja.failure.retry })
		await waitFor(() => expect(button).toBeVisible())
	},
} satisfies Story

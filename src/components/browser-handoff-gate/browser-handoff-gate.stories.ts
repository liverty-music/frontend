import {
	defineAureliaStory,
	type Meta,
	type StoryObj,
} from '@aurelia/storybook'
import { Registration } from 'aurelia'
import { expect, waitFor, within } from 'storybook/test'

import {
	type BrowserHandoffGate as Gate,
	IBrowserHandoffService,
} from '../../services/browser-handoff-service'
import { BrowserHandoffGate } from './browser-handoff-gate'

const gate = (app: string, menuAt: Gate['menuAt'] = 'top'): Gate => ({
	browser: { app, platform: 'android' },
	address: 'https://liverty-music.app/welcome?utm_source=x',
	opensBrowser: app === 'youtube',
	menuAt,
})

const meta = {
	title: 'Components/BrowserHandoffGate',
	component: BrowserHandoffGate,
	globals: { viewport: { value: 'mobile1' } },
	parameters: {
		layout: 'fullscreen',
		// The spotlights, the pointer's glow and the foil reach past the screen on
		// purpose; the screen clips them.
		fitsScreen: { disable: 'decorative light runs past the edges' },
	},
} satisfies Meta<typeof BrowserHandoffGate>

export default meta
type Story = StoryObj<typeof meta>

const render = (shown: Gate): Story['render'] => {
	return () =>
		defineAureliaStory({
			template: '<browser-handoff-gate></browser-handoff-gate>',
			register: [BrowserHandoffGate],
			items: [
				Registration.instance(IBrowserHandoffService, {
					gate: shown,
					openInBrowser: () => {},
					recordCopy: () => {},
				}),
			],
		})
}

async function openScreen(canvasElement: HTMLElement) {
	return within(await waitFor(() => within(canvasElement).getByRole('dialog')))
}

/** Most apps: the visitor uses the app's own menu, which the pointer shows. */
export const ByHand: Story = {
	render: render(gate('instagram')),
	play: async ({ canvasElement }) => {
		const screen = await openScreen(canvasElement)

		await expect(screen.getByTestId('browser-handoff-steps')).toBeVisible()
		await expect(screen.getByTestId('browser-handoff-pointer')).toBeVisible()
		await expect(screen.getByTestId('browser-handoff-copy')).toBeVisible()
	},
}

/** X on Android: its menu is in a bar at the bottom, so the pointer goes down. */
export const MenuBelow: Story = {
	render: render(gate('twitter', 'bottom')),
	play: async ({ canvasElement }) => {
		const screen = await openScreen(canvasElement)
		const steps = screen.getByTestId('browser-handoff-steps')

		await expect(
			screen.getByTestId('browser-handoff-pointer').getBoundingClientRect().top,
		).toBeGreaterThan(steps.getBoundingClientRect().bottom)
	},
}

/** YouTube on Android: one button, which opens the default browser. */
export const OneTap: Story = {
	render: render(gate('youtube')),
	play: async ({ canvasElement }) => {
		const screen = await openScreen(canvasElement)

		await expect(screen.getByTestId('browser-handoff-open')).toBeVisible()
		await expect(screen.queryByTestId('browser-handoff-pointer')).toBeNull()
	},
}

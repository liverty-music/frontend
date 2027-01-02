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

const gate = (
	app: string,
	platform: Gate['browser']['platform'] = 'android',
): Gate => ({
	browser: { app, platform },
	address: 'https://liverty-music.app/welcome?utm_source=x',
	opener:
		app === 'youtube' ? 'https://liverty-music.app/#opens-the-browser' : null,
})

const meta = {
	title: 'Components/BrowserHandoffGate',
	component: BrowserHandoffGate,
	globals: { viewport: { value: 'mobile1' } },
	parameters: {
		layout: 'fullscreen',
		// The spotlights and the foil reach past the screen on purpose; the screen
		// clips them.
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

/** Most apps: the visitor follows the steps in the app's own menu. */
export const ByHand: Story = {
	render: render(gate('twitter')),
	play: async ({ canvasElement }) => {
		const screen = await openScreen(canvasElement)

		await expect(screen.getByTestId('browser-handoff-steps')).toBeVisible()
		await expect(screen.getByTestId('browser-handoff-copy')).toBeVisible()
		await expect(screen.queryByTestId('browser-handoff-open')).toBeNull()
	},
}

/** The same on an iPhone: Safari, and the menu as iOS draws it. */
export const ByHandOnIphone: Story = {
	render: render(gate('twitter', 'ios')),
	play: async ({ canvasElement }) => {
		const screen = await openScreen(canvasElement)

		await expect(screen.getByRole('heading', { name: /Safari/ })).toBeVisible()
		await expect(screen.getByTestId('browser-handoff-steps')).toHaveTextContent(
			'…',
		)
	},
}

/** YouTube on Android, and LINE: one button, which opens the usual browser. */
export const OneTap: Story = {
	render: render(gate('youtube')),
	play: async ({ canvasElement }) => {
		const screen = await openScreen(canvasElement)

		await expect(screen.getByTestId('browser-handoff-open')).toBeVisible()
		await expect(screen.queryByTestId('browser-handoff-steps')).toBeNull()
	},
}

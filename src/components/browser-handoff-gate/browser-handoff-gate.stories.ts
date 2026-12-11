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

const gate = (opensBrowser: boolean): Gate => ({
	browser: {
		app: opensBrowser ? 'youtube' : 'twitter',
		platform: 'android',
	},
	address: 'https://liverty-music.app/welcome?utm_source=x',
	opensBrowser,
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

const render = (opensBrowser: boolean): Story['render'] => {
	return () =>
		defineAureliaStory({
			template: '<browser-handoff-gate></browser-handoff-gate>',
			register: [BrowserHandoffGate],
			items: [
				Registration.instance(IBrowserHandoffService, {
					gate: gate(opensBrowser),
					openInBrowser: () => {},
					recordCopy: () => {},
				}),
			],
		})
}

async function openScreen(canvasElement: HTMLElement) {
	return within(await waitFor(() => within(canvasElement).getByRole('dialog')))
}

/** X and most apps: the visitor uses the app's own menu, which the pointer shows. */
export const ByHand: Story = {
	render: render(false),
	play: async ({ canvasElement }) => {
		const screen = await openScreen(canvasElement)

		await expect(screen.getByTestId('browser-handoff-steps')).toBeVisible()
		await expect(screen.getByTestId('browser-handoff-pointer')).toBeVisible()
		await expect(screen.getByTestId('browser-handoff-copy')).toBeVisible()
	},
}

/** YouTube on Android: one button, which opens the default browser. */
export const OneTap: Story = {
	render: render(true),
	play: async ({ canvasElement }) => {
		const screen = await openScreen(canvasElement)

		await expect(screen.getByTestId('browser-handoff-open')).toBeVisible()
		await expect(screen.queryByTestId('browser-handoff-pointer')).toBeNull()
	},
}

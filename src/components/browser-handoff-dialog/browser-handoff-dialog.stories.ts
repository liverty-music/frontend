import {
	defineAureliaStory,
	type Meta,
	type StoryObj,
} from '@aurelia/storybook'
import { observable, Registration } from 'aurelia'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { transitionsEnded } from '../../../.storybook/transitions-ended'
import {
	type BrowserHandoffRequest,
	IBrowserHandoffService,
} from '../../services/browser-handoff-service'
import { BrowserHandoffDialog } from './browser-handoff-dialog'

/** The service as the dialog reads it: Android hands over, iOS shows steps. */
class FakeHandoff {
	@observable public request: BrowserHandoffRequest | null

	public constructor(platform: 'android' | 'ios') {
		this.request = { browser: { app: 'twitter', platform }, step: 'offer' }
	}

	public openInBrowser(): void {
		if (this.request?.browser.platform === 'ios') {
			this.request = { ...this.request, step: 'steps' }
		}
	}

	public continueHere(): void {
		this.request = null
	}
}

const meta = {
	title: 'Components/BrowserHandoffDialog',
	component: BrowserHandoffDialog,
	globals: { viewport: { value: 'mobile1' } },
} satisfies Meta<typeof BrowserHandoffDialog>

export default meta
type Story = StoryObj<typeof meta>

const render = (platform: 'android' | 'ios'): Story['render'] => {
	return () =>
		defineAureliaStory({
			template: '<browser-handoff-dialog></browser-handoff-dialog>',
			register: [BrowserHandoffDialog],
			items: [
				Registration.instance(
					IBrowserHandoffService,
					new FakeHandoff(platform),
				),
			],
		})
}

/** The open dialog, once its fade-in has ended. */
async function openDialog(canvasElement: HTMLElement): Promise<HTMLElement> {
	const dialog = await waitFor(
		() => within(canvasElement).getByRole('dialog'),
		{ timeout: 2000 },
	)
	await transitionsEnded(dialog)
	return dialog
}

/** On Android the offer hands the address to the default browser. */
export const Android: Story = {
	render: render('android'),
	play: async ({ canvasElement }) => {
		const dialog = within(await openDialog(canvasElement))

		await expect(dialog.getByTestId('browser-handoff-open')).toBeVisible()
		await expect(dialog.getByTestId('browser-handoff-continue')).toBeVisible()
	},
}

/** On iOS, choosing the usual browser shows the way to Safari. */
export const IOS: Story = {
	render: render('ios'),
	play: async ({ canvasElement }) => {
		const dialog = within(await openDialog(canvasElement))

		await userEvent.click(dialog.getByTestId('browser-handoff-open'))

		await expect(
			await dialog.findByTestId('browser-handoff-steps'),
		).toBeVisible()
		await expect(dialog.getByTestId('browser-handoff-copy')).toBeVisible()
	},
}

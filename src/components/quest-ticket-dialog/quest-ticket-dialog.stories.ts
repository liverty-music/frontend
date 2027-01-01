import {
	defineAureliaStory,
	type Meta,
	type StoryObj,
} from '@aurelia/storybook'
import { CustomElement, Registration } from 'aurelia'
import { expect, waitFor } from 'storybook/test'

import { atEveryPhoneWidthAndLanguage } from '../../../.storybook/phone-widths'
import { typefaceOf } from '../../../.storybook/typeface'
import { QUEST_KINDS } from '../../entities/quest'
import { IAnimationPreference } from '../../services/animation-preference'
import {
	expectNoAutospace,
	linesPastTheEdge,
} from '../quest-ticket/hook-room.fixture'
import { QuestTicketDialog } from './quest-ticket-dialog'

const meta = {
	title: 'Components/QuestTicketDialog',
	component: QuestTicketDialog,
	globals: { viewport: { value: 'mobile2' } },
} satisfies Meta<typeof QuestTicketDialog>

export default meta
type Story = StoryObj<typeof meta>

// No motion: a ticket is open at once, and the stories read it at rest.
const render: Story['render'] = () =>
	defineAureliaStory({
		template: '<quest-ticket-dialog></quest-ticket-dialog>',
		register: [QuestTicketDialog],
		items: [
			Registration.instance(IAnimationPreference, {
				enabled: false,
				reducedMotion: true,
			}),
		],
	})

function dialogOf(root: HTMLElement): {
	host: HTMLElement
	sut: QuestTicketDialog
} {
	const host = root.querySelector<HTMLElement>('quest-ticket-dialog')
	if (!host) throw new Error('no dialog')
	return { host, sut: CustomElement.for<QuestTicketDialog>(host).viewModel }
}

/** The hook's lines are inside the ticket and large enough. */
async function expectHookFits(host: HTMLElement): Promise<void> {
	const hook = host.querySelector<HTMLElement>('#quest-dialog-hook')
	const paper = host.querySelector<HTMLElement>('.b-text')
	if (!hook || !paper) throw new Error('no hook')
	await expect(hook.children.length).toBeGreaterThan(0)
	await expect(linesPastTheEdge(hook, paper)).toEqual([])
	for (const line of hook.children) {
		await expect(
			Number.parseFloat(getComputedStyle(line).fontSize),
		).toBeGreaterThanOrEqual(22)
	}
}

/** One ticket, opened: its hook is the only text in the brand typeface. */
export const Opened = {
	render,
	play: async ({ canvasElement }) => {
		const { host, sut } = dialogOf(canvasElement)
		await sut.open('follow', null)
		await waitFor(() => expect(sut.fontsReady).toBe(true))
		// @spec components/infrastructure/fan/web/global/design-tokens "Texts in the brand typeface"
		await expect(
			typefaceOf(host.querySelector('#quest-dialog-hook > span')),
		).toBe('851 Makapop')
		const message = host.querySelector('.message')
		await expect(typefaceOf(message)).toBe('851 Makapop')
		await expect(getComputedStyle(message as Element).fontSize).toBe('25px')
		for (const plain of ['.b-text p', '.go', '.later'])
			await expect(typefaceOf(host.querySelector(plain))).toBe('Noto Sans JP')
	},
} satisfies Story

/** Every ticket at the phone widths in both languages: each line fits. */
export const FitEveryPhoneWidthAndLanguage = {
	render,
	play: async ({ canvasElement }) => {
		const { host, sut } = dialogOf(canvasElement)
		for (const kind of QUEST_KINDS) {
			await sut.open(kind, null)
			await waitFor(() => expect(sut.fontsReady).toBe(true))
			// @spec components/infrastructure/fan/web/global/design-tokens "Hook of a quest ticket with Latin letters or digits"
			expectNoAutospace(host, '#quest-dialog-hook > span')
			await atEveryPhoneWidthAndLanguage(host, () => expectHookFits(host))
			await sut.settle()
		}
	},
} satisfies Story
